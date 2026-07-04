import { MAX_SITE_FILE_COUNT, MAX_TEXT_FILE_BYTES } from '@codeclub/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { siteRevision, siteRevisionFile } from '../src/db/schema';
import { mintPreviewToken } from '../src/preview-token';
import { setupTestApp, type TestHarness, TURNSTILE_VALID_TOKEN } from './harness';

/**
 * Personal-site Draft + sandboxed preview slice.
 *
 * The Draft surface (GET /api/site/draft, PUT /api/site/draft/files/:path) is
 * session-gated and only ever acts on the CALLER's own crew_member; every
 * write runs the shared site-file-policy inside the store, so a policy
 * refusal is a 422 with machine-readable reasons.
 *
 * The preview surface serves files at real TOKEN-CARRYING URLs: the sandbox
 * CSP makes every preview document an opaque origin, and browsers withhold
 * SameSite cookies from everything an opaque-origin document requests, so
 * the SERVING routes are gated by a short-lived signed token in the URL path
 * — never by the session cookie. Only the MINT endpoints are cookie-gated
 * (session for the member's own Draft, Organiser for any Revision), and every
 * preview response (text, images, 404s) carries
 * `Content-Security-Policy: sandbox allow-scripts` and
 * `Cache-Control: no-cache`. These integration tests drive the real Hono app
 * + Better Auth against an ephemeral Postgres; Revisions are seeded by direct
 * db inserts (Publish creates them for real in a later slice).
 */

const PASSWORD = 'correct-horse-battery';
const CSP = 'sandbox allow-scripts';

const ADA_INDEX = '<!doctype html><title>Ada</title><a href="about.html">about</a>';
const ADA_ABOUT =
  '<!doctype html><title>About Ada</title><script type="module" src="game.js"></script>';
const ADA_CSS = 'h1 { color: rebeccapurple; }';
const ADA_JS = "import './game.js'; export const score = 0;";
// Not a decodable PNG — nothing sniffs content, so any bytes round-trip.
const CAT_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02, 0x03]);

let h: TestHarness;
let adaCookie: string;
let benCookie: string;
let organiserCookie: string;

beforeAll(async () => {
  h = await setupTestApp({ organiserUsernames: ['olwen'] });
  adaCookie = await joinAdmittedSignedIn('ada');
  benCookie = await joinAdmittedSignedIn('ben');
  organiserCookie = await joinAdmittedSignedIn('olwen');
});

afterAll(async () => {
  await h.teardown();
});

// --- request helpers ----------------------------------------------------------

function postJoin(body: Record<string, unknown>): Promise<Response> {
  return h.request('/api/join', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ turnstileToken: TURNSTILE_VALID_TOKEN, ...body }),
  });
}

function signIn(username: string, password: string): Promise<Response> {
  return h.request('/api/auth/sign-in/username', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
}

function cookieFrom(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0] ?? '')
    .filter(Boolean)
    .join('; ');
}

async function joinAdmittedSignedIn(username: string): Promise<string> {
  expect((await postJoin({ username, password: PASSWORD })).status).toBe(201);
  await h.admitByUsername(username);
  const signed = await signIn(username, PASSWORD);
  expect(signed.status).toBe(200);
  const cookie = cookieFrom(signed);
  expect(cookie).not.toBe('');
  return cookie;
}

function getDraft(cookie?: string): Promise<Response> {
  return h.request('/api/site/draft', { headers: cookie ? { cookie } : {} });
}

function putText(path: string, content: string, cookie?: string): Promise<Response> {
  return h.request(`/api/site/draft/files/${encodeURIComponent(path)}`, {
    method: 'PUT',
    headers: cookie
      ? { 'content-type': 'application/json', cookie }
      : { 'content-type': 'application/json' },
    body: JSON.stringify({ content }),
  });
}

function putImage(path: string, bytes: Buffer, cookie: string): Promise<Response> {
  return h.request(`/api/site/draft/files/${encodeURIComponent(path)}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/octet-stream', cookie },
    body: new Uint8Array(bytes),
  });
}

/** Mint a Draft preview token for the session — the cookie's ONLY preview role. */
async function draftPreviewToken(cookie: string): Promise<string> {
  const res = await h.request('/api/site/preview/token', { headers: { cookie } });
  expect(res.status, 'expected 200 minting a Draft preview token').toBe(200);
  const body = (await res.json()) as { ok: true; token: string };
  return body.token;
}

/**
 * Fetch a preview file the way the sandboxed iframe does: token in the path,
 * NO cookie — an opaque-origin document has none to send.
 */
function getPreview(token: string, path: string): Promise<Response> {
  return h.request(`/api/site/preview/${token}${path}`);
}

interface DraftListBody {
  ok: boolean;
  files: Array<{
    path: string;
    bytes: number;
    contentType: string;
    kind: string;
    content?: string;
  }>;
}

interface RefusalBody {
  ok: false;
  error: string;
  reasons?: string[];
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

// --- tests ----------------------------------------------------------------------

describe('site draft: signed out', () => {
  it('refuses the Draft list, writes, and the token mint with 401', async () => {
    expect((await getDraft()).status).toBe(401);
    expect((await putText('index.html', '<h1>hi</h1>')).status).toBe(401);
    expect((await h.request('/api/site/preview/token')).status).toBe(401);
  });

  it('refuses serving under a garbage token with 401', async () => {
    expect((await getPreview('not-a-real-token', '/')).status).toBe(401);
    expect((await getPreview('not-a-real-token', '/index.html')).status).toBe(401);
  });
});

describe('site draft: writes and the file list', () => {
  it('creates text files and lists them with contents, sorted by path', async () => {
    for (const [path, content] of [
      ['index.html', ADA_INDEX],
      ['about.html', ADA_ABOUT],
      ['style.css', ADA_CSS],
      ['game.js', ADA_JS],
    ] as const) {
      const res = await putText(path, content, adaCookie);
      expect(res.status, `expected 200 putting ${path}`).toBe(200);
    }

    const res = await getDraft(adaCookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as DraftListBody;
    expect(body.files.map((f) => f.path)).toEqual([
      'about.html',
      'game.js',
      'index.html',
      'style.css',
    ]);
    const index = body.files.find((f) => f.path === 'index.html');
    expect(index).toMatchObject({
      kind: 'text',
      contentType: 'text/html; charset=utf-8',
      bytes: Buffer.byteLength(ADA_INDEX),
      content: ADA_INDEX,
    });
    const js = body.files.find((f) => f.path === 'game.js');
    expect(js?.contentType).toBe('text/javascript; charset=utf-8');
  });

  it('replaces an existing file in place (no phantom new file)', async () => {
    const before = ((await (await getDraft(adaCookie)).json()) as DraftListBody).files.length;
    const res = await putText('style.css', 'h1 { color: coral; }', adaCookie);
    expect(res.status).toBe(200);

    const body = (await (await getDraft(adaCookie)).json()) as DraftListBody;
    expect(body.files.length).toBe(before);
    expect(body.files.find((f) => f.path === 'style.css')?.content).toBe('h1 { color: coral; }');
  });

  it('normalises the path before writing (Index.HTML lands as index.html)', async () => {
    const res = await putText('Index.HTML', '<h1>normalised</h1>', adaCookie);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { path: string }).path).toBe('index.html');
    // Restore the multi-page index for the preview tests below.
    expect((await putText('index.html', ADA_INDEX, adaCookie)).status).toBe(200);
  });

  it('accepts an image as raw request bytes', async () => {
    const res = await putImage('cat.png', CAT_PNG, adaCookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { kind: string; contentType: string; bytes: number };
    expect(body.kind).toBe('image');
    expect(body.contentType).toBe('image/png');
    expect(body.bytes).toBe(CAT_PNG.byteLength);

    // Listed by name/size only — images carry no content field.
    const list = (await (await getDraft(adaCookie)).json()) as DraftListBody;
    const cat = list.files.find((f) => f.path === 'cat.png');
    expect(cat?.kind).toBe('image');
    expect(cat?.content).toBeUndefined();
  });
});

describe('site draft: policy refusals are 422 with reasons', () => {
  it('refuses a directory path', async () => {
    const res = await putText('css/style.css', 'x', adaCookie);
    expect(res.status).toBe(422);
    const body = (await res.json()) as RefusalBody;
    expect(body.error).toBe('invalid_file');
    expect(body.reasons).toContain('has_directory');
  });

  it('refuses an unsupported extension (svg is scriptable, never allowed)', async () => {
    const res = await putText('logo.svg', '<svg></svg>', adaCookie);
    expect(res.status).toBe(422);
    expect(((await res.json()) as RefusalBody).reasons).toContain('unsupported_extension');
  });

  it('refuses a malformed filename', async () => {
    const res = await putText('my page.html', 'x', adaCookie);
    expect(res.status).toBe(422);
    expect(((await res.json()) as RefusalBody).reasons).toContain('invalid_format');
  });

  it('refuses a text file over the per-file byte cap', async () => {
    const res = await putText('big.html', 'x'.repeat(MAX_TEXT_FILE_BYTES + 1), adaCookie);
    expect(res.status).toBe(422);
    expect(((await res.json()) as RefusalBody).reasons).toContain('file_too_large');
  });

  it('refuses the write that would exceed the file-count cap', async () => {
    // A dedicated member so the cap does not disturb the other tests.
    const cookie = await joinAdmittedSignedIn('capten');
    for (let i = 0; i < MAX_SITE_FILE_COUNT; i++) {
      const res = await putText(`f${String(i).padStart(2, '0')}.html`, '<p>x</p>', cookie);
      expect(res.status).toBe(200);
    }
    const over = await putText('one-more.html', '<p>x</p>', cookie);
    expect(over.status).toBe(422);
    expect(((await over.json()) as RefusalBody).reasons).toContain('too_many_files');

    // Replacing an existing file at the cap is still fine.
    const replace = await putText('f00.html', '<p>replaced</p>', cookie);
    expect(replace.status).toBe(200);
  });

  it('refuses a text put with a malformed body as 400', async () => {
    const noContent = await h.request('/api/site/draft/files/index.html', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie: adaCookie },
      body: JSON.stringify({ nope: true }),
    });
    expect(noContent.status).toBe(400);

    const badJson = await h.request('/api/site/draft/files/index.html', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie: adaCookie },
      body: 'not json',
    });
    expect(badJson.status).toBe(400);
  });
});

describe("site preview: the caller's own Draft", () => {
  let adaToken: string;

  beforeAll(async () => {
    adaToken = await draftPreviewToken(adaCookie);
  });

  it('mints a URL-path-safe token with an expiry, never cacheable', async () => {
    const res = await h.request('/api/site/preview/token', { headers: { cookie: adaCookie } });
    expect(res.status).toBe(200);
    // A live bearer token on a GET riding a proxy — nothing may cache it.
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = (await res.json()) as { ok: boolean; token: string; expiresAt: string };
    expect(body.ok).toBe(true);
    expect(body.token).not.toContain('/');
    expect(encodeURIComponent(body.token)).toBe(body.token);
    expect(new Date(body.expiresAt).getTime()).toBeGreaterThan(Date.now());
  });

  it('serves the index at the directory URL with the sandbox CSP and no-cache', async () => {
    for (const path of ['/', '']) {
      const res = await getPreview(adaToken, path);
      expect(res.status, `expected 200 for ".../preview/<token>${path}"`).toBe(200);
      expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
      expect(res.headers.get('cache-control')).toBe('no-cache');
      expect(res.headers.get('content-security-policy')).toBe(CSP);
      expect(await res.text()).toBe(ADA_INDEX);
    }
  });

  it('serves sibling pages, css, and js modules at real relative URLs', async () => {
    // Multi-page navigation: index links about.html, which loads game.js as an
    // ES module — each resolves as a plain sibling URL under the SAME token
    // segment, so the opaque-origin document needs no cookie for any of them.
    const about = await getPreview(adaToken, '/about.html');
    expect(about.status).toBe(200);
    expect(await about.text()).toBe(ADA_ABOUT);

    const css = await getPreview(adaToken, '/style.css');
    expect(css.headers.get('content-type')).toBe('text/css; charset=utf-8');

    const js = await getPreview(adaToken, '/game.js');
    expect(js.status).toBe(200);
    expect(js.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(js.headers.get('content-security-policy')).toBe(CSP);
  });

  it('serves images with the CSP and no-cache (a Draft edit must show immediately)', async () => {
    const res = await getPreview(adaToken, '/cat.png');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('cache-control')).toBe('no-cache');
    expect(res.headers.get('content-security-policy')).toBe(CSP);
    expect(Array.from(new Uint8Array(await res.arrayBuffer()))).toEqual(Array.from(CAT_PNG));
  });

  it('answers a missing or policy-invalid path with 404 — CSP included', async () => {
    for (const path of ['/missing.html', '/logo.svg', '/..%2findex.html']) {
      const res = await getPreview(adaToken, path);
      expect(res.status, `expected 404 for ${path}`).toBe(404);
      expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
      expect(res.headers.get('cache-control')).toBe('no-cache');
      expect(res.headers.get('content-security-policy')).toBe(CSP);
    }
  });

  it('refuses an EXPIRED token with 401 — the session cookie is no fallback', async () => {
    const adaId = await h.crewMemberIdByUsername('ada');
    const expired = mintPreviewToken(
      h.previewTokenSecret,
      { kind: 'draft', crewMemberId: adaId },
      new Date(Date.now() - 1000),
    );
    const res = await h.request(`/api/site/preview/${expired}/index.html`, {
      headers: { cookie: adaCookie },
    });
    expect(res.status).toBe(401);
  });

  it('no longer serves files by cookie alone (the pre-token contract is gone)', async () => {
    const res = await h.request('/api/site/preview/index.html', {
      headers: { cookie: adaCookie },
    });
    // "index.html" parses as a (garbage) token, never as a cookie-gated path.
    expect(res.status).toBe(401);
  });

  it('refuses a REVISION-scoped token here with 401 — scopes never cross surfaces', async () => {
    const revisionToken = mintPreviewToken(
      h.previewTokenSecret,
      { kind: 'revision', revisionId: '00000000-0000-4000-8000-000000000000' },
      new Date(Date.now() + 60_000),
    );
    expect((await getPreview(revisionToken, '/')).status).toBe(401);
    expect((await getPreview(revisionToken, '/index.html')).status).toBe(401);
  });
});

describe('site preview: isolation between members', () => {
  it("a token only ever resolves its OWN member's Draft — never another's", async () => {
    expect((await putText('index.html', '<h1>Ben</h1>', benCookie)).status).toBe(200);

    // Same mint URL, different sessions → tokens for different Drafts.
    const adaToken = await draftPreviewToken(adaCookie);
    const benToken = await draftPreviewToken(benCookie);
    expect(await (await getPreview(adaToken, '/')).text()).toBe(ADA_INDEX);
    expect(await (await getPreview(benToken, '/')).text()).toBe('<h1>Ben</h1>');

    // A file only ada has is a 404 under ben's token — a token names ONE
    // member's Draft, so there is nothing to tamper with.
    const benSteals = await getPreview(benToken, '/style.css');
    expect(benSteals.status).toBe(404);
  });

  it("keeps the Draft LIST to the caller's own files too", async () => {
    const body = (await (await getDraft(benCookie)).json()) as DraftListBody;
    expect(body.files.map((f) => f.path)).toEqual(['index.html']);
  });
});

describe('site preview: Organiser-minted Revision preview', () => {
  let revisionId: string;
  let revisionToken: string;

  beforeAll(async () => {
    const adaId = await h.crewMemberIdByUsername('ada');
    revisionId = await seedRevision(adaId, [
      { path: 'index.html', content: Buffer.from('<h1>Frozen snapshot</h1>') },
      { path: 'page2.html', content: Buffer.from('<h1>Page two</h1>') },
      { path: 'app.js', content: Buffer.from('export const frozen = true;') },
    ]);
    revisionToken = await revisionPreviewToken(revisionId);
  });

  async function revisionPreviewToken(id: string): Promise<string> {
    const res = await h.request(`/api/site/revisions/${id}/preview-token`, {
      headers: { cookie: organiserCookie },
    });
    expect(res.status, 'expected 200 minting a Revision preview token').toBe(200);
    return ((await res.json()) as { token: string }).token;
  }

  /** Token in the path, NO cookie — exactly what the sandboxed iframe sends. */
  function getRevisionPreview(token: string, path: string): Promise<Response> {
    return h.request(`/api/site/revisions/${revisionId}/preview/${token}${path}`);
  }

  it('serves any Revision by token, cookie-free, sandbox CSP on every response', async () => {
    for (const path of ['/', '']) {
      const res = await getRevisionPreview(revisionToken, path);
      expect(res.status, `expected 200 for ".../preview/<token>${path}"`).toBe(200);
      expect(res.headers.get('content-security-policy')).toBe(CSP);
      expect(res.headers.get('cache-control')).toBe('no-cache');
      expect(await res.text()).toBe('<h1>Frozen snapshot</h1>');
    }

    const page2 = await getRevisionPreview(revisionToken, '/page2.html');
    expect(await page2.text()).toBe('<h1>Page two</h1>');

    const js = await getRevisionPreview(revisionToken, '/app.js');
    expect(js.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
  });

  it('previews the frozen snapshot, not the Draft (later Draft edits change nothing)', async () => {
    expect((await putText('index.html', '<h1>Edited after publish</h1>', adaCookie)).status).toBe(
      200,
    );
    const res = await getRevisionPreview(revisionToken, '/');
    expect(await res.text()).toBe('<h1>Frozen snapshot</h1>');
    // Restore for any later assertions.
    expect((await putText('index.html', ADA_INDEX, adaCookie)).status).toBe(200);
  });

  it("refuses the MINT to non-Organisers with 403 — including the Revision's own member", async () => {
    for (const cookie of [adaCookie, benCookie, undefined]) {
      const res = await h.request(`/api/site/revisions/${revisionId}/preview-token`, {
        headers: cookie ? { cookie } : {},
      });
      expect(res.status).toBe(403);
    }
  });

  it('refuses serving with a garbage, expired, or WRONG-SCOPE token with 403', async () => {
    expect((await getRevisionPreview('not-a-real-token', '/')).status).toBe(403);

    const expired = mintPreviewToken(
      h.previewTokenSecret,
      { kind: 'revision', revisionId },
      new Date(Date.now() - 1000),
    );
    expect((await getRevisionPreview(expired, '/')).status).toBe(403);

    // A member's DRAFT token opens no Revision…
    const adaDraftToken = await draftPreviewToken(adaCookie);
    expect((await getRevisionPreview(adaDraftToken, '/')).status).toBe(403);

    // …and a token for revision A opens no OTHER revision.
    const otherToken = mintPreviewToken(
      h.previewTokenSecret,
      { kind: 'revision', revisionId: '00000000-0000-4000-8000-000000000000' },
      new Date(Date.now() + 60_000),
    );
    expect((await getRevisionPreview(otherToken, '/')).status).toBe(403);
  });

  it('answers a missing file and an unknown Revision with a CSP-carrying 404, malformed mint ids too', async () => {
    const missing = await getRevisionPreview(revisionToken, '/nothing.html');
    expect(missing.status).toBe(404);
    expect(missing.headers.get('content-security-policy')).toBe(CSP);

    // A well-formed id that names nothing mints fine and serves a 404.
    const unknownId = '00000000-0000-4000-8000-000000000000';
    const unknownToken = await revisionPreviewToken(unknownId);
    const unknown = await h.request(`/api/site/revisions/${unknownId}/preview/${unknownToken}/`);
    expect(unknown.status).toBe(404);
    expect(unknown.headers.get('content-security-policy')).toBe(CSP);

    // A malformed id can never name a Revision — refused at mint time.
    const malformed = await h.request('/api/site/revisions/not-a-uuid/preview-token', {
      headers: { cookie: organiserCookie },
    });
    expect(malformed.status).toBe(404);
  });
});
