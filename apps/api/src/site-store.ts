import {
  isImagePath,
  validatePublish,
  validateSiteWrite,
  type SiteFileKind,
  type SitePublishErrorCode,
  type SiteWriteErrorCode,
} from '@codeclub/shared';
import { and, asc, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import type { Database } from './db/client';
import {
  crewMember,
  siteDraftFile,
  siteRevision,
  siteRevisionFile,
  user as userTable,
} from './db/schema';

/**
 * site-store — ALL Personal-site data access: Draft files, Revision snapshots,
 * and the pending/live Revision pointers on crew_member. Route modules and the
 * serving middleware go through this store; they never query the site tables
 * directly, so the policy gates and the serving invariant live in exactly one
 * place.
 *
 * Ships the SERVING reads, the Draft read/write surface, and the publish-time
 * snapshot. Every Draft write runs the shared site-file-policy INSIDE the
 * store (putDraftFile), so no caller — route handler or the AI chat's
 * edit-apply — can forget the gate; snapshotDraft runs the shared publish
 * policy the same way and freezes the Draft + points the lifecycle pointer in
 * ONE transaction.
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
 * Just the member's Draft file paths, ordered — the light read for callers
 * that only need publish-readiness (validatePublish) or a name list, never
 * the file bytes.
 */
export async function listDraftPaths(db: Database, crewMemberId: string): Promise<string[]> {
  const rows = await db
    .select({ path: siteDraftFile.path })
    .from(siteDraftFile)
    .where(eq(siteDraftFile.crew_member_id, crewMemberId))
    .orderBy(asc(siteDraftFile.path));
  return rows.map((row) => row.path);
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

/** Where a Publish points the freshly frozen Revision (the machine's next state). */
export type SnapshotTarget = 'pending' | 'live';

/** The outcome of a policy-gated publish snapshot. */
export type SnapshotDraftResult =
  { ok: true; revisionId: string } | { ok: false; errors: SitePublishErrorCode[] };

/**
 * Freeze the member's CURRENT Draft into an immutable Revision and point the
 * lifecycle pointer at it, all in ONE transaction — a Publish can never leave
 * a Revision half-written or a pointer at a snapshot that does not exist.
 *
 * The store runs the shared publish policy itself (at least one file, an
 * index.html) and returns the refusal codes. `target` is the state machine's
 * next state: 'pending' freezes for Verification (a first Publish, or the
 * first after a trust reset — re-publishing simply re-points the pending
 * pointer at the new snapshot, replacing the one under review); 'live'
 * re-points the live pointer instantly (a verified member's later Publishes).
 * Earlier Revisions are never touched — they remain as rollback history.
 */
export async function snapshotDraft(
  db: Database,
  crewMemberId: string,
  target: SnapshotTarget,
): Promise<SnapshotDraftResult> {
  return db.transaction(async (tx) => {
    const files = await tx
      .select({ path: siteDraftFile.path, content: siteDraftFile.content })
      .from(siteDraftFile)
      .where(eq(siteDraftFile.crew_member_id, crewMemberId));

    const publishable = validatePublish(files.map((f) => f.path));
    if (!publishable.ok) {
      return { ok: false, errors: publishable.errors };
    }

    const inserted = await tx
      .insert(siteRevision)
      .values({ crew_member_id: crewMemberId })
      .returning({ id: siteRevision.id });
    const revisionId = inserted[0]?.id;
    if (revisionId == null) {
      throw new Error('snapshotDraft: revision insert returned no row');
    }

    await tx
      .insert(siteRevisionFile)
      .values(files.map((f) => ({ revision_id: revisionId, path: f.path, content: f.content })));

    const now = new Date();
    const pointer =
      target === 'pending'
        ? { pending_revision_id: revisionId, updated_at: now }
        : { live_revision_id: revisionId, updated_at: now };
    await tx.update(crewMember).set(pointer).where(eq(crewMember.id, crewMemberId));

    return { ok: true, revisionId };
  });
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

/** One Publish as the Organiser's feed reads it (newest first). */
export interface PublishFeedRow {
  revisionId: string;
  userId: string;
  username: string | null;
  displayUsername: string | null;
  displayName: string;
  /** The member's CURRENT slug — null after a release (the feed is history). */
  slug: string | null;
  publishedAt: Date;
  /**
   * Image paths present in this Revision but NOT in the member's previous one
   * (previous by creation order, regardless of what is live). The Organiser's
   * attention flag: images arrive by upload and are the riskiest class of
   * change, so a Publish that introduced any is called out in the feed.
   */
  imagesAdded: number;
  isLive: boolean;
  isPending: boolean;
}

/**
 * The Organiser's publish feed: the most recent Revisions across every member,
 * newest first, each carrying its owner's name fields, current lifecycle
 * pointers, and the images-added diff against that member's previous Revision.
 * Revisions are immutable and never deleted, so this doubles as the audit
 * trail — entries survive rollbacks, unpublishes, and released names.
 */
export async function publishFeed(db: Database, limit: number): Promise<PublishFeedRow[]> {
  const recent = await db
    .select({
      revisionId: siteRevision.id,
      crewMemberId: siteRevision.crew_member_id,
      publishedAt: siteRevision.created_at,
      userId: crewMember.user_id,
      username: userTable.username,
      displayUsername: userTable.displayUsername,
      displayName: crewMember.display_name,
      slug: crewMember.slug,
      liveRevisionId: crewMember.live_revision_id,
      pendingRevisionId: crewMember.pending_revision_id,
    })
    .from(siteRevision)
    .innerJoin(crewMember, eq(crewMember.id, siteRevision.crew_member_id))
    .innerJoin(userTable, eq(userTable.id, crewMember.user_id))
    .orderBy(desc(siteRevision.created_at), desc(siteRevision.id))
    .limit(limit);
  if (recent.length === 0) return [];

  // Every involved member's Revisions in creation order, to find each feed
  // entry's PREDECESSOR — "previous" means previous Publish, never whichever
  // Revision happens to be live after a rollback.
  const memberIds = [...new Set(recent.map((r) => r.crewMemberId))];
  const ordered = await db
    .select({ id: siteRevision.id, crewMemberId: siteRevision.crew_member_id })
    .from(siteRevision)
    .where(inArray(siteRevision.crew_member_id, memberIds))
    .orderBy(asc(siteRevision.created_at), asc(siteRevision.id));
  const previousOf = new Map<string, string>();
  const lastSeen = new Map<string, string>();
  for (const row of ordered) {
    const prev = lastSeen.get(row.crewMemberId);
    if (prev != null) previousOf.set(row.id, prev);
    lastSeen.set(row.crewMemberId, row.id);
  }

  // Image paths for the feed Revisions and their predecessors — paths only,
  // never the bytes; the diff is a set difference of names.
  const wanted = new Set<string>(recent.map((r) => r.revisionId));
  for (const r of recent) {
    const prev = previousOf.get(r.revisionId);
    if (prev != null) wanted.add(prev);
  }
  const files = await db
    .select({ revisionId: siteRevisionFile.revision_id, path: siteRevisionFile.path })
    .from(siteRevisionFile)
    .where(inArray(siteRevisionFile.revision_id, [...wanted]));
  const imagesByRevision = new Map<string, Set<string>>();
  for (const file of files) {
    if (!isImagePath(file.path)) continue;
    const set = imagesByRevision.get(file.revisionId) ?? new Set<string>();
    set.add(file.path);
    imagesByRevision.set(file.revisionId, set);
  }

  const EMPTY: ReadonlySet<string> = new Set();
  return recent.map((r) => {
    const images = imagesByRevision.get(r.revisionId) ?? EMPTY;
    const prevId = previousOf.get(r.revisionId);
    const prevImages = (prevId != null ? imagesByRevision.get(prevId) : undefined) ?? EMPTY;
    let imagesAdded = 0;
    for (const path of images) {
      if (!prevImages.has(path)) imagesAdded += 1;
    }
    return {
      revisionId: r.revisionId,
      userId: r.userId,
      username: r.username,
      displayUsername: r.displayUsername,
      displayName: r.displayName,
      slug: r.slug,
      publishedAt: r.publishedAt,
      imagesAdded,
      isLive: r.liveRevisionId === r.revisionId,
      isPending: r.pendingRevisionId === r.revisionId,
    };
  });
}

/** One Revision in a member's history, as the rollback picker reads it. */
export interface MemberRevisionRow {
  id: string;
  created_at: Date;
  fileCount: number;
}

/**
 * One member's whole Revision history, newest first — the Organiser's rollback
 * picker. Counts files per Revision (a cheap size cue) but never loads bytes;
 * content review goes through the Revision preview.
 */
export async function listMemberRevisions(
  db: Database,
  crewMemberId: string,
): Promise<MemberRevisionRow[]> {
  return db
    .select({
      id: siteRevision.id,
      created_at: siteRevision.created_at,
      fileCount: sql<number>`count(${siteRevisionFile.path})::int`,
    })
    .from(siteRevision)
    .leftJoin(siteRevisionFile, eq(siteRevisionFile.revision_id, siteRevision.id))
    .where(eq(siteRevision.crew_member_id, crewMemberId))
    .groupBy(siteRevision.id, siteRevision.created_at)
    .orderBy(desc(siteRevision.created_at), desc(siteRevision.id));
}

/**
 * The crew_member id a Revision belongs to, or null when no such Revision
 * exists. The rollback route's ownership check — an Organiser can only ever
 * re-point a member's live site at that member's OWN history. `revisionId`
 * must already be uuid-shaped (the route guards before querying).
 */
export async function revisionOwner(db: Database, revisionId: string): Promise<string | null> {
  const rows = await db
    .select({ crew_member_id: siteRevision.crew_member_id })
    .from(siteRevision)
    .where(eq(siteRevision.id, revisionId))
    .limit(1);
  return rows[0]?.crew_member_id ?? null;
}

/** One live member as the public Crew list advertises them. */
export interface LiveCrewRow {
  displayName: string;
  slug: string;
}

/**
 * The public Crew list: ONLY members whose site is live AND advertised
 * (slug_verified_at stamped and a live Revision on the air — the lifecycle
 * keeps the two consistent, and both are checked so a drifted row can never
 * advertise a dark site). Nothing not-live is ever listed: building, awaiting
 * Verification, unpublished, and released members all drop out here.
 */
export async function listLiveCrew(db: Database): Promise<LiveCrewRow[]> {
  const rows = await db
    .select({ displayName: crewMember.display_name, slug: crewMember.slug })
    .from(crewMember)
    .where(
      and(
        isNotNull(crewMember.slug),
        isNotNull(crewMember.slug_verified_at),
        isNotNull(crewMember.live_revision_id),
      ),
    )
    .orderBy(asc(crewMember.slug));
  // Non-null by the isNotNull filter; the fallback keeps the type honest.
  return rows.map((r) => ({ displayName: r.displayName, slug: r.slug ?? '' }));
}
