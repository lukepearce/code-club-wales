import { isOrganiser, SITE_INDEX_PATH, validateSitePath } from '@codeclub/shared';
import { eq } from 'drizzle-orm';
import { type Context, Hono } from 'hono';
import type { Auth } from './auth';
import type { Database } from './db/client';
import { crewMember } from './db/schema';
import { mintPreviewToken, verifyPreviewToken, type PreviewScope } from './preview-token';
import { NOT_FOUND_HTML, siteFileHeaders } from './site-serving';
import { draftFileContent, revisionFileContent } from './site-store';

/**
 * site-preview — the sandboxed preview surface: two gates over ONE serving
 * mechanism.
 *
 *   GET /api/site/preview/token                     mint a Draft token (session-gated)
 *   GET /api/site/preview/:token/                   the token's OWN Draft
 *   GET /api/site/preview/:token/:path
 *   GET /api/site/revisions/:revisionId/preview-token        mint (Organiser-gated)
 *   GET /api/site/revisions/:revisionId/preview/:token/      the frozen Revision
 *   GET /api/site/revisions/:revisionId/preview/:token/:path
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
 * The FILE routes are gated by a short-lived signed token in the URL path,
 * never by the cookie: the sandbox's opaque origin has a null "site for
 * cookies", so browsers withhold SameSite cookies from every subresource and
 * in-preview navigation the document makes (verified in headless Chromium —
 * only the iframe's own navigation carried the session). Riding the token in
 * the PATH means every relative URL inside the member's HTML inherits it for
 * free. Only the MINT endpoints check the caller: the session resolves the
 * member's own crew_member (the mint URL carries no member id, so there is
 * nothing to tamper with; the SIGNED token payload does name one — ids are
 * not secrets, and the HMAC stops forgery), the Organiser gate covers
 * Revisions. A leaked token is bounded — it reads that one member's Draft as
 * it stands, or one frozen Revision, until PREVIEW_TOKEN_TTL_MS runs out.
 *
 * File-response headers come from site-serving's siteFileHeaders, so preview
 * and live serving can never disagree on types.
 */

export interface SitePreviewDeps {
  /** Better Auth instance, used to resolve the caller's session from headers. */
  auth: Auth;
  /** The pooled db, for the Draft/Revision file reads and the mint gates. */
  db: Database;
  /** HMAC secret the preview tokens are signed with (domain-separated inside
   * preview-token, so sharing the Better Auth secret is safe). */
  previewTokenSecret: string;
}

/** The sandbox policy on EVERY preview response (matches the iframe attribute). */
export const PREVIEW_CSP = 'sandbox allow-scripts';

/**
 * How long a minted preview token lives. Generous on purpose: the SPA mints a
 * fresh token per preview (re)mount, so the TTL only has to outlast one
 * uninterrupted look at a preview. A Draft token reads the Draft LIVE (edits
 * made during the TTL included) — still only that one member's site, content
 * its holder could watch render anyway.
 */
export const PREVIEW_TOKEN_TTL_MS = 60 * 60 * 1000;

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

/** The minted-token response body, shared by both mint endpoints. `no-store`:
 * this is a live bearer token on a GET riding a proxy — nothing may cache it. */
function mintedResponse(c: Context, secret: string, scope: PreviewScope): Response {
  const expiresAt = new Date(Date.now() + PREVIEW_TOKEN_TTL_MS);
  const token = mintPreviewToken(secret, scope, expiresAt);
  c.header('Cache-Control', 'no-store');
  return c.json({ ok: true, token, expiresAt: expiresAt.toISOString() }, 200);
}

/**
 * The Draft preview surface. Mounted at /api/site/preview. `/token` (static,
 * so it wins over the `:token` param) is the ONLY cookie-gated route: it
 * resolves the CALLER's own crew_member and mints a token for exactly that
 * Draft — member A holds no URL that names member B's files. The file routes
 * trust the token alone. Both `/:token` and `/:token/` serve the index
 * (createApp is non-strict; a sub-app's own strict option would be lost in
 * the route() merge) — the SPA iframe uses the trailing-slash form so
 * relative links resolve correctly.
 */
export function createDraftPreviewApp(deps: SitePreviewDeps): Hono {
  const app = new Hono();

  app.get('/token', async (c) => {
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
        return mintedResponse(c, deps.previewTokenSecret, {
          kind: 'draft',
          crewMemberId: member.id,
        });
      }
    }
    return c.json(
      { ok: false, error: 'unauthenticated', message: 'Sign in to preview your Draft.' },
      401,
    );
  });

  /** The crew_member whose Draft a token unlocks, or null for any refusal
   * (garbage, expired, or a Revision-scoped token presented here). */
  function crewMemberIdFromToken(token: string): string | null {
    const scope = verifyPreviewToken(deps.previewTokenSecret, token, new Date());
    return scope?.kind === 'draft' ? scope.crewMemberId : null;
  }

  /** The one refusal every dead-token request gets, whatever killed the token. */
  const expiredLink = (c: Context): Response =>
    c.json({ ok: false, error: 'unauthenticated', message: 'This preview link has expired.' }, 401);

  async function serveDraftFile(c: Context, token: string, path: string): Promise<Response> {
    const crewMemberId = crewMemberIdFromToken(token);
    if (crewMemberId == null) return expiredLink(c);
    const content = await draftFileContent(deps.db, crewMemberId, path);
    if (content == null) return previewNotFound(c);
    return previewFile(c, path, content);
  }

  app.get('/:token', (c) => serveDraftFile(c, c.req.param('token'), SITE_INDEX_PATH));

  app.get('/:token/:path', (c) => {
    const path = canonicalPath(c.req.param('path'));
    if (path == null) {
      // Only a live token gets even the friendly 404 — refusals stay uniform.
      if (crewMemberIdFromToken(c.req.param('token')) == null) return expiredLink(c);
      return previewNotFound(c);
    }
    return serveDraftFile(c, c.req.param('token'), path);
  });

  return app;
}

/**
 * The Revision preview surface. Mounted at /api/site/revisions. The mint
 * route carries the organiser.ts guard — a valid session whose crew_member
 * has the Organiser flag; every other caller is refused with 403 — and its
 * token names ONE Revision by id. The file routes trust the token alone,
 * refusing any token whose scope is not exactly the Revision in the URL. The
 * Verification queue (site.ts) reviews each PENDING Revision through this.
 */
export function createRevisionPreviewApp(deps: SitePreviewDeps): Hono {
  const app = new Hono();

  /** The mint gate's refusal: the caller isn't the Organiser. */
  const forbidden = (c: Context): Response =>
    c.json({ ok: false, error: 'forbidden', message: 'Organisers only.' }, 403);

  /** The serving refusal: the token is dead or names a different scope. Same
   * 403 + error code as the old Organiser-gated contract, but the message
   * tells the truth — the file routes are token-gated, not session-gated. */
  const badToken = (c: Context): Response =>
    c.json(
      {
        ok: false,
        error: 'forbidden',
        message: 'This preview link has expired or does not open this Revision.',
      },
      403,
    );

  app.get('/:revisionId/preview-token', async (c) => {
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
        const revisionId = c.req.param('revisionId');
        // A malformed id can never name a Revision — refuse at mint time.
        if (!UUID_PATTERN.test(revisionId)) return previewNotFound(c);
        return mintedResponse(c, deps.previewTokenSecret, { kind: 'revision', revisionId });
      }
    }
    return forbidden(c);
  });

  async function serveRevisionFile(
    c: Context,
    revisionId: string,
    token: string,
    path: string,
  ): Promise<Response> {
    const scope = verifyPreviewToken(deps.previewTokenSecret, token, new Date());
    // The token must name EXACTLY the Revision in the URL — a Draft token or
    // another Revision's token opens nothing here.
    if (scope?.kind !== 'revision' || scope.revisionId !== revisionId) {
      return badToken(c);
    }
    const content = await revisionFileContent(deps.db, revisionId, path);
    if (content == null) return previewNotFound(c);
    return previewFile(c, path, content);
  }

  app.get('/:revisionId/preview/:token', (c) =>
    serveRevisionFile(c, c.req.param('revisionId'), c.req.param('token'), SITE_INDEX_PATH),
  );

  app.get('/:revisionId/preview/:token/:path', (c) => {
    const path = canonicalPath(c.req.param('path'));
    if (path == null) return Promise.resolve(previewNotFound(c));
    return serveRevisionFile(c, c.req.param('revisionId'), c.req.param('token'), path);
  });

  return app;
}
