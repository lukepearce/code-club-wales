import { validateSiteWrite, type SiteFileKind, type SiteWriteErrorCode } from '@codeclub/shared';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { Database } from './db/client';
import { crewMember, siteDraftFile, siteRevisionFile } from './db/schema';

/**
 * site-store — ALL Personal-site data access: Draft files, Revision snapshots,
 * and the live-Revision pointer on crew_member. Route modules and the serving
 * middleware go through this store; they never query the site tables directly,
 * so the policy gates and the serving invariant live in exactly one place.
 *
 * Ships the SERVING reads and the Draft read/write surface. Every Draft write
 * runs the shared site-file-policy INSIDE the store (putDraftFile), so no
 * caller — route handler today, the AI chat's edit-apply tomorrow — can forget
 * the gate. The publish-time snapshot (Draft → immutable Revision) lands with
 * the lifecycle slice.
 */

/** One Draft file as the store hands it to callers (paths are canonical). */
export interface DraftFileRow {
  path: string;
  content: Buffer;
  updated_at: Date;
}

/** The outcome of a policy-gated Draft write. */
export type DraftWriteResult =
  { ok: true; path: string; kind: SiteFileKind } | { ok: false; errors: SiteWriteErrorCode[] };

/** A member's whole Draft, ordered by path for a stable file list. */
export async function listDraftFiles(db: Database, crewMemberId: string): Promise<DraftFileRow[]> {
  return db
    .select({
      path: siteDraftFile.path,
      content: siteDraftFile.content,
      updated_at: siteDraftFile.updated_at,
    })
    .from(siteDraftFile)
    .where(eq(siteDraftFile.crew_member_id, crewMemberId))
    .orderBy(asc(siteDraftFile.path));
}

/**
 * One file's raw bytes from a member's Draft, or null when the Draft holds no
 * file at that path. `path` must already be canonical — Draft rows only ever
 * store canonical paths (putDraftFile normalises before writing).
 */
export async function draftFileContent(
  db: Database,
  crewMemberId: string,
  path: string,
): Promise<Buffer | null> {
  const rows = await db
    .select({ content: siteDraftFile.content })
    .from(siteDraftFile)
    .where(and(eq(siteDraftFile.crew_member_id, crewMemberId), eq(siteDraftFile.path, path)))
    .limit(1);
  return rows[0]?.content ?? null;
}

/**
 * Create or replace one Draft file, validated by the shared site-file-policy
 * against the member's CURRENT Draft (path rules, per-file cap for the file's
 * kind, file-count cap, whole-site byte cap). The store runs the policy itself
 * and returns the refusal codes — it is the gate no caller can forget. On
 * success the file is upserted under its canonical path.
 */
export async function putDraftFile(
  db: Database,
  crewMemberId: string,
  rawPath: string,
  content: Buffer,
): Promise<DraftWriteResult> {
  // Sizes only — the policy needs byte counts, never the bytes themselves.
  const existing = await db
    .select({
      path: siteDraftFile.path,
      bytes: sql<number>`octet_length(${siteDraftFile.content})`,
    })
    .from(siteDraftFile)
    .where(eq(siteDraftFile.crew_member_id, crewMemberId));

  const validated = validateSiteWrite({ path: rawPath, bytes: content.byteLength }, existing);
  if (!validated.ok) {
    return { ok: false, errors: validated.errors };
  }

  const now = new Date();
  await db
    .insert(siteDraftFile)
    .values({ crew_member_id: crewMemberId, path: validated.value, content, updated_at: now })
    .onConflictDoUpdate({
      target: [siteDraftFile.crew_member_id, siteDraftFile.path],
      set: { content, updated_at: now },
    });

  return { ok: true, path: validated.value, kind: validated.kind };
}

/**
 * The live Revision id for a slug, or null when that subdomain has no live
 * site. THE serving invariant (CONTEXT.md): a site is on the air iff the
 * owning member's `live_revision_id` is non-null — an unknown slug, a claimed-
 * but-never-published slug, and an unpublished site all read the same null
 * here, so callers cannot leak WHY a subdomain is dark.
 */
export async function liveRevisionIdBySlug(db: Database, slug: string): Promise<string | null> {
  const rows = await db
    .select({ live_revision_id: crewMember.live_revision_id })
    .from(crewMember)
    .where(eq(crewMember.slug, slug))
    .limit(1);
  return rows[0]?.live_revision_id ?? null;
}

/**
 * One file's raw bytes from an immutable Revision, or null when the Revision
 * holds no file at that path. `path` must already be canonical (the shared
 * site-file-policy's normalised form) — Revision rows only ever store
 * canonical paths.
 */
export async function revisionFileContent(
  db: Database,
  revisionId: string,
  path: string,
): Promise<Buffer | null> {
  const rows = await db
    .select({ content: siteRevisionFile.content })
    .from(siteRevisionFile)
    .where(and(eq(siteRevisionFile.revision_id, revisionId), eq(siteRevisionFile.path, path)))
    .limit(1);
  return rows[0]?.content ?? null;
}
