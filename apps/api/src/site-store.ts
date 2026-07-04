import { and, eq } from 'drizzle-orm';
import type { Database } from './db/client';
import { crewMember, siteRevisionFile } from './db/schema';

/**
 * site-store — ALL Personal-site data access: Draft files, Revision snapshots,
 * and the live-Revision pointer on crew_member. Route modules and the serving
 * middleware go through this store; they never query the site tables directly,
 * so the policy gates and the serving invariant live in exactly one place.
 *
 * This slice ships the SERVING reads. The Draft read/write surface (which runs
 * the shared site-file-policy on every write) and the publish-time snapshot
 * land with the editor and lifecycle slices.
 */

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
