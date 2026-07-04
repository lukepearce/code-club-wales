import { isOrganiser, SITE_INDEX_PATH, validateSitePath } from '@codeclub/shared';
import { eq } from 'drizzle-orm';
import { type Context, Hono } from 'hono';
import type { Auth } from './auth';
import type { Database } from './db/client';
import { crewMember } from './db/schema';
import { NOT_FOUND_HTML, siteFileHeaders } from './site-serving';
import { draftFileContent, revisionFileContent } from './site-store';

/**
 * site-preview — the sandboxed preview surface: two gates over ONE serving
 * mechanism.
 *
 *   GET /api/site/preview/            the caller's OWN Draft (session-gated)
 *   GET /api/site/preview/:path
 *   GET /api/site/revisions/:revisionId/preview/         any Revision by id
 *   GET /api/site/revisions/:revisionId/preview/:path    (Organiser-gated)
 *
 * Files are served at REAL URLs (never `iframe srcdoc`), so relative links,
 * multi-page navigation, and ES module imports inside the preview all work —
 * a member's `index.html` linking `style.css` resolves against the preview
 * directory and lands back here.
 *
 * EVERY response — text, images, and 404s alike — carries
 * `Content-Security-Policy: sandbox allow-scripts`, so the member's HTML/JS
 * runs as an OPAQUE ORIGIN: games and scripts work, but the document has no
 * same-origin access to the API, and an AI-written script can never act with
 * the member's cookie. The SPA embeds the preview in an iframe whose sandbox
 * attribute matches this CSP. Everything is `no-cache` (images included —
 * unlike live serving, a Draft edit must show up on the very next refresh).
 *
 * The Draft gate resolves the CALLER's crew_member from the session and only
 * ever serves that member's files — no member id travels in the URL, so there
 * is nothing to tamper with. The Revision gate is the organiser.ts guard;
 * it is consumed by the Verification queue (a later slice) but ships and is
 * enforced here. File-response headers come from site-serving's
 * siteFileHeaders, so preview and live serving can never disagree on types.
 */

export interface SitePreviewDeps {
  /** Better Auth instance, used to resolve the caller's session from headers. */
  auth: Auth;
  /** The pooled db, for the Draft/Revision file reads and the gates. */
  db: Database;
}

/** The sandbox policy on EVERY preview response (matches the iframe attribute). */
export const PREVIEW_CSP = 'sandbox allow-scripts';

/** Shape of a Postgres uuid — checked before querying so a malformed Revision
 * id in the URL reads as not-found rather than a database cast error. */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The friendly 404, with the sandbox CSP like every other preview response. */
function previewNotFound(c: Context): Response {
  return c.body(NOT_FOUND_HTML, 404, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-cache',
    'Content-Security-Policy': PREVIEW_CSP,
  });
}

/** A preview file response: shared content types, forced no-cache, sandbox CSP. */
function previewFile(c: Context, path: string, content: Buffer): Response {
  const headers = siteFileHeaders(path);
  if (headers == null) {
    // Unreachable: the path passed validateSitePath, so the policy can name
    // its type — kept as a guard so a policy drift fails closed.
    return previewNotFound(c);
  }
  return c.body(new Uint8Array(content), 200, {
    'Content-Type': headers.contentType,
    'Cache-Control': 'no-cache',
    'Content-Security-Policy': PREVIEW_CSP,
  });
}

/** The canonical path a `:path` param names, or null when the policy refuses it. */
function canonicalPath(raw: string): string | null {
  const validated = validateSitePath(raw);
  return validated.ok ? validated.value : null;
}

/** The caller's crew_member id is resolved once by the gate, then trusted. */
type DraftPreviewEnv = { Variables: { crewMemberId: string } };

/**
 * The session-gated own-Draft preview. Mounted at /api/site/preview. Both
 * `/preview` and `/preview/` serve the index (createApp is non-strict; a
 * sub-app's own strict option would be lost in the route() merge) — the SPA
 * iframe uses the trailing-slash form so relative links resolve correctly.
 */
export function createDraftPreviewApp(deps: SitePreviewDeps): Hono<DraftPreviewEnv> {
  const app = new Hono<DraftPreviewEnv>();

  // The Draft gate: session → the caller's OWN crew_member. The preview can
  // only ever resolve the caller's Draft — member A has no URL that names
  // member B's files.
  app.use('*', async (c, next) => {
    const authed = await deps.auth.api.getSession({ headers: c.req.raw.headers });
    const userId = authed?.user.id;
    if (userId) {
      const rows = await deps.db
        .select({ id: crewMember.id })
        .from(crewMember)
        .where(eq(crewMember.user_id, userId))
        .limit(1);
      const member = rows[0];
      if (member) {
        c.set('crewMemberId', member.id);
        await next();
        return;
      }
    }
    return c.json(
      { ok: false, error: 'unauthenticated', message: 'Sign in to preview your Draft.' },
      401,
    );
  });

  async function serveDraftFile(c: Context<DraftPreviewEnv>, path: string): Promise<Response> {
    const content = await draftFileContent(deps.db, c.get('crewMemberId'), path);
    if (content == null) return previewNotFound(c);
    return previewFile(c, path, content);
  }

  app.get('/', (c) => serveDraftFile(c, SITE_INDEX_PATH));

  app.get('/:path', (c) => {
    const path = canonicalPath(c.req.param('path'));
    if (path == null) return Promise.resolve(previewNotFound(c));
    return serveDraftFile(c, path);
  });

  return app;
}

/**
 * The Organiser-gated Revision preview. Mounted at /api/site/revisions. Same
 * guard as organiser.ts: a valid session whose crew_member carries the
 * Organiser flag; every other caller is refused with 403. Addresses any
 * Revision by id — Verification reviews the frozen snapshot, never the Draft.
 */
export function createRevisionPreviewApp(deps: SitePreviewDeps): Hono {
  const app = new Hono();

  app.use('*', async (c, next) => {
    const authed = await deps.auth.api.getSession({ headers: c.req.raw.headers });
    const userId = authed?.user.id;
    if (userId) {
      const rows = await deps.db
        .select({ is_organiser: crewMember.is_organiser })
        .from(crewMember)
        .where(eq(crewMember.user_id, userId))
        .limit(1);
      const member = rows[0];
      if (member && isOrganiser(member)) {
        await next();
        return;
      }
    }
    return c.json({ ok: false, error: 'forbidden', message: 'Organisers only.' }, 403);
  });

  async function serveRevisionFile(
    c: Context,
    revisionId: string,
    path: string,
  ): Promise<Response> {
    // A malformed id can never name a Revision — 404 like any missing file
    // (still carrying the CSP), instead of a uuid cast error from Postgres.
    if (!UUID_PATTERN.test(revisionId)) return previewNotFound(c);
    const content = await revisionFileContent(deps.db, revisionId, path);
    if (content == null) return previewNotFound(c);
    return previewFile(c, path, content);
  }

  app.get('/:revisionId/preview', (c) =>
    serveRevisionFile(c, c.req.param('revisionId'), SITE_INDEX_PATH),
  );

  app.get('/:revisionId/preview/:path', (c) => {
    const path = canonicalPath(c.req.param('path'));
    if (path == null) return Promise.resolve(previewNotFound(c));
    return serveRevisionFile(c, c.req.param('revisionId'), path);
  });

  return app;
}
