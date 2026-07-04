import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crewMember, siteRevision, siteRevisionFile } from '../src/db/schema';
import { setupTestApp, type TestHarness, TURNSTILE_VALID_TOKEN } from './harness';

/**
 * Personal-site wildcard serving slice.
 *
 * A request whose Host is an unknown `<label>.codeclub.wales` subdomain is
 * answered by the serving middleware — the owning member's live Revision file
 * with the correct content type and cache policy, or the ONE neutral
 * placeholder — and never falls through to the API routes. Explicit hosts
 * (apex, www, my, api) and non-codeclub hosts (localhost) pass through
 * untouched. These integration tests drive the real Hono app with hand-set
 * Host headers against an ephemeral Postgres; Revisions are seeded by direct
 * db inserts (the Publish flow that creates them for real is a later slice).
 */

const PASSWORD = 'correct-horse-battery';

const INDEX_HTML = '<!doctype html><title>Ada</title><h1>Hello from Ada</h1>';
const STYLE_CSS = 'h1 { color: rebeccapurple; }';
// Not a decodable PNG — serving never sniffs content, so any bytes round-trip.
const CAT_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02, 0x03]);

let h: TestHarness;

beforeAll(async () => {
  h = await setupTestApp();

  // ada: a live site — slug + a Revision + the live pointer (+ verified stamp,
  // matching the "live and advertised" invariant).
  const adaId = await joinAdmitted('ada');
  const revisionId = await seedRevision(adaId, [
    { path: 'index.html', content: Buffer.from(INDEX_HTML) },
    { path: 'style.css', content: Buffer.from(STYLE_CSS) },
    { path: 'cat.png', content: CAT_PNG },
  ]);
  const now = new Date();
  await h.db
    .update(crewMember)
    .set({
      slug: 'ada-site',
      slug_claimed_at: now,
      slug_verified_at: now,
      live_revision_id: revisionId,
    })
    .where(eq(crewMember.id, adaId));

  // ben: claimed a slug but never published — no Revision, no live pointer.
  const benId = await joinAdmitted('ben');
  await h.db
    .update(crewMember)
    .set({ slug: 'ben-builds', slug_claimed_at: now })
    .where(eq(crewMember.id, benId));

  // cai: published once, then unpublished — a Revision exists but the live
  // pointer (and the verified stamp) are cleared.
  const caiId = await joinAdmitted('cai');
  await seedRevision(caiId, [{ path: 'index.html', content: Buffer.from('<h1>gone</h1>') }]);
  await h.db
    .update(crewMember)
    .set({ slug: 'cai-town', slug_claimed_at: now })
    .where(eq(crewMember.id, caiId));
});

afterAll(async () => {
  await h.teardown();
});

// --- seeding helpers ---------------------------------------------------------

function postJoin(body: Record<string, unknown>): Promise<Response> {
  return h.request('/api/join', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ turnstileToken: TURNSTILE_VALID_TOKEN, ...body }),
  });
}

/** Join + admit via the real API, then resolve the crew_member id for seeding. */
async function joinAdmitted(username: string): Promise<string> {
  expect((await postJoin({ username, password: PASSWORD })).status).toBe(201);
  await h.admitByUsername(username);
  return h.crewMemberIdByUsername(username);
}

/** Insert a Revision + its files directly (Publish creates these for real later). */
async function seedRevision(
  crewMemberId: string,
  files: Array<{ path: string; content: Buffer }>,
): Promise<string> {
  const inserted = await h.db
    .insert(siteRevision)
    .values({ crew_member_id: crewMemberId })
    .returning({ id: siteRevision.id });
  const revision = inserted[0];
  if (!revision) throw new Error('seedRevision: insert returned no row');
  await h.db
    .insert(siteRevisionFile)
    .values(files.map((f) => ({ revision_id: revision.id, path: f.path, content: f.content })));
  return revision.id;
}

// --- request helpers ---------------------------------------------------------

function get(path: string, host: string, init?: RequestInit): Promise<Response> {
  return h.request(path, { ...init, headers: { host, ...(init?.headers ?? {}) } });
}

// --- tests --------------------------------------------------------------------

describe('site serving: a live site', () => {
  it('serves index.html at / with text/html and no-cache', async () => {
    const res = await get('/', 'ada-site.codeclub.wales');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('no-cache');
    expect(await res.text()).toBe(INDEX_HTML);
  });

  it('serves a css file with text/css and no-cache', async () => {
    const res = await get('/style.css', 'ada-site.codeclub.wales');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/css; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('no-cache');
    expect(await res.text()).toBe(STYLE_CSS);
  });

  it('serves an image byte-for-byte with image/png and a short public max-age', async () => {
    const res = await get('/cat.png', 'ada-site.codeclub.wales');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('cache-control')).toBe('public, max-age=300');
    const body = new Uint8Array(await res.arrayBuffer());
    expect(Array.from(body)).toEqual(Array.from(CAT_PNG));
  });

  it('matches the host case-insensitively and ignores a :port suffix', async () => {
    const res = await get('/', 'ADA-SITE.CodeClub.Wales:8443');
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(INDEX_HTML);
  });

  it('answers HEAD like GET, headers only', async () => {
    const res = await get('/', 'ada-site.codeclub.wales', { method: 'HEAD' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('no-cache');
    expect(await res.text()).toBe('');
  });

  it('serves a friendly reason-free 404 (no-cache) for a file the Revision lacks', async () => {
    const res = await get('/missing.html', 'ada-site.codeclub.wales');
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('no-cache');
    const body = await res.text();
    expect(body).toContain('<h1>');
    // Reason-free: never a bare error dump, no policy internals.
    expect(body).not.toMatch(/revision|unpublished|unclaimed/i);
  });

  it('refuses nested and policy-invalid paths with the same friendly 404', async () => {
    for (const path of ['/css/style.css', '/logo.svg', '/my%20page.html', '/..%2findex.html']) {
      const res = await get(path, 'ada-site.codeclub.wales');
      expect(res.status, `expected 404 for ${path}`).toBe(404);
      expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
    }
  });

  it('refuses non-GET/HEAD methods with 405', async () => {
    for (const method of ['POST', 'PUT', 'DELETE']) {
      const res = await get('/', 'ada-site.codeclub.wales', { method });
      expect(res.status, `expected 405 for ${method}`).toBe(405);
      expect(res.headers.get('allow')).toBe('GET, HEAD');
    }
  });
});

describe('site serving: subdomains with no live site', () => {
  it('serves ONE identical neutral placeholder (200, no-cache) for unknown, claimed-unpublished, and unpublished slugs', async () => {
    const hosts = [
      'nobody.codeclub.wales', // never claimed by anyone
      'ben-builds.codeclub.wales', // claimed, never published
      'cai-town.codeclub.wales', // published once, then unpublished
    ];
    const bodies: string[] = [];
    for (const host of hosts) {
      const res = await get('/', host);
      expect(res.status, `expected 200 for ${host}`).toBe(200);
      expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
      expect(res.headers.get('cache-control')).toBe('no-cache');
      bodies.push(await res.text());
    }
    // IDENTICAL bodies: a visitor can never tell WHY a subdomain is dark.
    expect(bodies[1]).toBe(bodies[0]);
    expect(bodies[2]).toBe(bodies[0]);
    expect(bodies[0]).not.toMatch(/unclaimed|unpublished|error|404/i);
  });

  it('serves the placeholder for every path, not just /', async () => {
    const root = await get('/', 'nobody.codeclub.wales');
    const deep = await get('/anything.html', 'nobody.codeclub.wales');
    expect(deep.status).toBe(200);
    expect(await deep.text()).toBe(await root.text());
  });

  it('never lets a non-explicit subdomain fall through to the API routes', async () => {
    // 'auth' is infra-ish but NOT an explicit host; '/health' is a real API
    // route — the answer must be the placeholder page, not the API's JSON.
    const res = await get('/health', 'auth.codeclub.wales');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect((await res.text()).includes('"status"')).toBe(false);
  });

  it('treats multi-level labels as site territory (placeholder, no fall-through)', async () => {
    const res = await get('/', 'a.b.codeclub.wales');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
  });

  it('refuses non-GET/HEAD methods with 405 before any lookup', async () => {
    const res = await get('/', 'nobody.codeclub.wales', { method: 'POST' });
    expect(res.status).toBe(405);
  });
});

describe('site serving: explicit hosts and non-codeclub hosts pass through', () => {
  it('lets the apex and the explicit subdomains reach /health', async () => {
    for (const host of [
      'codeclub.wales',
      'www.codeclub.wales',
      'my.codeclub.wales',
      'api.codeclub.wales',
    ]) {
      const res = await get('/health', host);
      expect(res.status, `expected /health via ${host}`).toBe(200);
      expect(await res.json()).toEqual({ status: 'ok' });
    }
  });

  it('lets the api host reach the API routes themselves', async () => {
    // Signed out, so /api/site answers 401 — proof the request reached the
    // site surface rather than being swallowed by site serving.
    const res = await get('/api/site', 'api.codeclub.wales');
    expect(res.status).toBe(401);
  });

  it('passes localhost (with port) and host-less requests through untouched', async () => {
    const withPort = await get('/health', 'localhost:3000');
    expect(withPort.status).toBe(200);
    expect(await withPort.json()).toEqual({ status: 'ok' });

    const hostless = await h.request('/health');
    expect(hostless.status).toBe(200);
  });

  it('passes other domains that merely END with the apex string through', async () => {
    // notcodeclub.wales is a different domain — endsWith('.codeclub.wales')
    // must not match it. It reaches the API and 404s like any unknown route.
    const res = await get('/nothing-here', 'notcodeclub.wales');
    expect(res.status).toBe(404);
  });
});
