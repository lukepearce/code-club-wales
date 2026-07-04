import { contentTypeFor, isImagePath, SITE_INDEX_PATH, validateSitePath } from '@codeclub/shared';
import type { Context, MiddlewareHandler } from 'hono';
import type { Database } from './db/client';
import { PLACEHOLDER_HTML } from './site-placeholder';
import { liveRevisionIdBySlug, revisionFileContent } from './site-store';

/**
 * site-serving — the wildcard host middleware that puts Personal sites on the
 * air. One `*.codeclub.wales` DNS record points every subdomain at this API;
 * this middleware runs FIRST (before CORS and every API route) and answers any
 * request whose Host is not an explicit infrastructure subdomain by mapping
 * `<slug>.codeclub.wales` → the owning Crew member's live Revision → the file.
 *
 * Routing rules:
 *   - No Host, a host outside the apex domain (localhost, Railway internal),
 *     the apex itself, or an explicit subdomain (www/my/api) → pass through to
 *     the API routes untouched. Explicit DNS records beat the wildcard, and so
 *     does this list.
 *   - Every OTHER `<label>.codeclub.wales` — legacy slugs, infra-ish names like
 *     `auth`, even multi-level labels — belongs to site serving and must NEVER
 *     fall through to the API surface. GET/HEAD only.
 *
 * Cache policy (CONTEXT.md — no CDN caching in v1, so takedowns and rollbacks
 * are effectively immediate): text is `no-cache`, images get a short
 * `max-age`. Subdomains with no live site serve ONE identical, reason-free
 * placeholder with a 200 — unclaimed, claimed-never-published, and unpublished
 * are indistinguishable from outside.
 */

/** Subdomains with explicit DNS records that the wildcard must never shadow. */
const EXPLICIT_SUBDOMAINS: ReadonlySet<string> = new Set(['www', 'my', 'api']);

/**
 * The friendly not-found page a LIVE site serves for a path its Revision does
 * not hold. Reason-free and self-contained, like the placeholder. Exported so
 * the Draft/Revision preview routes (site-preview.ts) answer a missing file
 * with the same page — one serving mechanism, one 404.
 */
export const NOT_FOUND_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Page not found</title>
    <style>
      body {
        margin: 0;
        min-height: 100vh;
        display: grid;
        place-items: center;
        font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
        background: #fdf6ec;
        color: #3a3a3a;
        text-align: center;
      }
      main {
        padding: 2rem;
      }
      h1 {
        font-size: 1.6rem;
        margin: 0 0 0.5rem;
      }
      p {
        margin: 0.25rem 0;
        color: #6b6b6b;
      }
      a {
        color: #e07a5f;
      }
    </style>
  </head>
  <body>
    <main>
      <h1>Page not found</h1>
      <p>This page isn&rsquo;t part of the site &mdash; try the <a href="/">home page</a>.</p>
    </main>
  </body>
</html>
`;

export interface SiteServingOptions {
  /** The pooled db, for the slug → live Revision → file reads. */
  db: Database;
  /** The apex domain whose subdomains are Personal sites. */
  apexDomain?: string;
}

/**
 * The Content-Type and Cache-Control a canonical site path is served with:
 * text `no-cache` (edits, takedowns, and rollbacks bite immediately), images
 * a short public `max-age` (they are content-heavy and change rarely). Null
 * for any path the file policy refuses — callers never serve a file the
 * policy cannot name a type for. Shared with the Draft/Revision preview
 * routes so one serving mechanism backs both.
 */
export function siteFileHeaders(
  path: string,
): { contentType: string; cacheControl: string } | null {
  const contentType = contentTypeFor(path);
  if (contentType == null) return null;
  return {
    contentType,
    cacheControl: isImagePath(path) ? 'public, max-age=300' : 'no-cache',
  };
}

/**
 * The canonical site path a request URL asks for: `/` means the index page,
 * otherwise the sole path segment run through the shared file policy. Null
 * when the request cannot name a servable file (nested path, malformed
 * percent-encoding, or a path the policy refuses).
 */
function resolveSitePath(requestPath: string): string | null {
  if (requestPath === '/') return SITE_INDEX_PATH;
  let decoded: string;
  try {
    decoded = decodeURIComponent(requestPath);
  } catch {
    return null;
  }
  const candidate = decoded.startsWith('/') ? decoded.slice(1) : decoded;
  // Flat sites only — validateSitePath refuses separators too, but checking
  // here keeps decoded traversal attempts (`/../x`) on the same refusal path.
  if (candidate.includes('/')) return null;
  const validated = validateSitePath(candidate);
  return validated.ok ? validated.value : null;
}

/** An HTML response with the serving cache policy; HEAD gets headers only. */
function htmlResponse(c: Context, html: string, status: 200 | 404, isHead: boolean): Response {
  const headers = {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-cache',
  };
  return isHead ? c.body(null, status, headers) : c.body(html, status, headers);
}

export function createSiteServingMiddleware(options: SiteServingOptions): MiddlewareHandler {
  const { db } = options;
  const apexDomain = (options.apexDomain ?? 'codeclub.wales').toLowerCase();
  const apexSuffix = `.${apexDomain}`;

  return async (c, next) => {
    // The Host header, port stripped (Railway/local dev append one), lowered.
    const rawHost = c.req.header('host');
    if (!rawHost) return next();
    const host = rawHost.replace(/:\d+$/, '').toLowerCase();

    if (host === apexDomain || !host.endsWith(apexSuffix)) return next();
    const label = host.slice(0, host.length - apexSuffix.length);
    if (EXPLICIT_SUBDOMAINS.has(label)) return next();

    // From here on this request belongs to site serving — it must never fall
    // through to the API routes, whatever the outcome.
    const method = c.req.method.toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      return c.text('Method Not Allowed', 405, { Allow: 'GET, HEAD' });
    }
    const isHead = method === 'HEAD';

    // No live Revision — unknown slug, claimed-never-published, unpublished —
    // serves the ONE identical placeholder for every path, with a 200 and no
    // hint of which case it is.
    const liveRevisionId = await liveRevisionIdBySlug(db, label);
    if (liveRevisionId == null) {
      return htmlResponse(c, PLACEHOLDER_HTML, 200, isHead);
    }

    const path = resolveSitePath(c.req.path);
    if (path == null) {
      return htmlResponse(c, NOT_FOUND_HTML, 404, isHead);
    }

    const content = await revisionFileContent(db, liveRevisionId, path);
    if (content == null) {
      return htmlResponse(c, NOT_FOUND_HTML, 404, isHead);
    }

    const headers = siteFileHeaders(path);
    if (headers == null) {
      // Unreachable: the path passed validateSitePath, so the policy can name
      // its type — kept as a guard so a policy drift fails closed.
      return htmlResponse(c, NOT_FOUND_HTML, 404, isHead);
    }

    const fileHeaders = {
      'Content-Type': headers.contentType,
      'Cache-Control': headers.cacheControl,
    };
    if (isHead) {
      return c.body(null, 200, fileHeaders);
    }
    // Drizzle bytea reads come back as node Buffers; Hono bodies take
    // web-platform types, so convert explicitly (a copy, but files are capped).
    return c.body(new Uint8Array(content), 200, fileHeaders);
  };
}
