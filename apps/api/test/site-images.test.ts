import { MAX_IMAGE_FILE_BYTES, MAX_SITE_FILE_COUNT } from '@codeclub/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crewMember, siteRevision, siteRevisionFile } from '../src/db/schema';
import { setupTestApp, type TestHarness, TURNSTILE_VALID_TOKEN } from './harness';

/**
 * Personal-site images + serving polish slice.
 *
 * Images join the Draft as RAW request bytes on the same PUT route text files
 * use as JSON — raster allowlist only (png/jpg/jpeg/gif/webp; svg is
 * scriptable and always refused), with the shared site-file-policy's caps
 * enforced inside the store. The bytes then round-trip untouched through the
 * sandboxed Draft preview (no-cache + CSP, like every preview response) and —
 * once a Revision holds them and the live pointer is set — live wildcard
 * serving with the short public max-age, while HTML stays no-cache. Subdomains
 * with no live site serve the ONE club-branded, reason-free placeholder.
 *
 * These integration tests drive the real Hono app against an ephemeral
 * Postgres; the live Revision is seeded by direct db inserts (the Publish flow
 * that creates them for real is a parallel slice), which proves the serving
 * path end to end without it.
 */

const PASSWORD = 'correct-horse-battery';
const CSP = 'sandbox allow-scripts';

// Not decodable images — nothing sniffs content, so any bytes round-trip.
// Distinct leading bytes per file so a byte-for-byte assertion means something.
const PHOTO_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xaa, 0xbb, 0xcc]);
const SNAP_JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02]);
const POSE_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x03, 0x04]);
const DANCE_GIF = Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x05]);
const HERO_WEBP = Buffer.from([0x52, 0x49, 0x46, 0x46, 0x06, 0x07, 0x08]);

const INDEX_HTML = '<!doctype html><title>Ada</title><img src="photo.png" alt="my photo">';

let h: TestHarness;
let adaCookie: string;

beforeAll(async () => {
  h = await setupTestApp();
  adaCookie = await joinAdmittedSignedIn('ada');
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

function putText(path: string, content: string, cookie: string): Promise<Response> {
  return h.request(`/api/site/draft/files/${encodeURIComponent(path)}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ content }),
  });
}

/** PUT an image the way the SPA upload does: the request body IS the bytes. */
function putImage(path: string, bytes: Buffer, cookie: string): Promise<Response> {
  return h.request(`/api/site/draft/files/${encodeURIComponent(path)}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/octet-stream', cookie },
    body: new Uint8Array(bytes),
  });
}

/** Mint a Draft preview token for the session, then fetch the file the way the
 * sandboxed iframe does: token in the path, no cookie on the file request. */
async function getPreview(path: string, cookie: string): Promise<Response> {
  const minted = await h.request('/api/site/preview/token', { headers: { cookie } });
  expect(minted.status, 'expected 200 minting a Draft preview token').toBe(200);
  const { token } = (await minted.json()) as { token: string };
  return h.request(`/api/site/preview/${token}${path}`);
}

function getServed(path: string, host: string, init?: RequestInit): Promise<Response> {
  return h.request(path, { ...init, headers: { host, ...(init?.headers ?? {}) } });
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

describe('image upload: the raster allowlist', () => {
  it('accepts every allowlisted extension as raw request bytes', async () => {
    const uploads: Array<[string, Buffer, string]> = [
      ['photo.png', PHOTO_PNG, 'image/png'],
      ['snap.jpg', SNAP_JPG, 'image/jpeg'],
      ['pose.jpeg', POSE_JPEG, 'image/jpeg'],
      ['dance.gif', DANCE_GIF, 'image/gif'],
      ['hero.webp', HERO_WEBP, 'image/webp'],
    ];
    for (const [path, bytes, contentType] of uploads) {
      const res = await putImage(path, bytes, adaCookie);
      expect(res.status, `expected 200 uploading ${path}`).toBe(200);
      const body = (await res.json()) as { kind: string; contentType: string; bytes: number };
      expect(body.kind).toBe('image');
      expect(body.contentType).toBe(contentType);
      expect(body.bytes).toBe(bytes.byteLength);
    }
  });

  it('refuses svg with the policy machine code (scriptable, never an image here)', async () => {
    const res = await putImage('logo.svg', Buffer.from('<svg onload="alert(1)"/>'), adaCookie);
    expect(res.status).toBe(422);
    const body = (await res.json()) as RefusalBody;
    expect(body.error).toBe('invalid_file');
    expect(body.reasons).toContain('unsupported_extension');
  });

  it('refuses every other non-allowlisted type the same way', async () => {
    for (const path of ['photo.bmp', 'photo.tiff', 'icon.ico', 'movie.mp4', 'font.woff2']) {
      const res = await putImage(path, Buffer.from([0x00, 0x01]), adaCookie);
      expect(res.status, `expected 422 for ${path}`).toBe(422);
      expect(((await res.json()) as RefusalBody).reasons).toContain('unsupported_extension');
    }
  });
});

describe('image upload: byte and file-count caps', () => {
  it('accepts an image exactly at the per-file cap and refuses one byte over', async () => {
    const atCap = await putImage('big.png', Buffer.alloc(MAX_IMAGE_FILE_BYTES, 1), adaCookie);
    expect(atCap.status).toBe(200);

    const over = await putImage('huge.png', Buffer.alloc(MAX_IMAGE_FILE_BYTES + 1, 1), adaCookie);
    expect(over.status).toBe(422);
    expect(((await over.json()) as RefusalBody).reasons).toContain('file_too_large');
  });

  it('refuses the image upload that would exceed the file-count cap', async () => {
    // A dedicated member so the cap does not disturb the other tests.
    const cookie = await joinAdmittedSignedIn('capten');
    for (let i = 0; i < MAX_SITE_FILE_COUNT; i++) {
      const res = await putText(`f${String(i).padStart(2, '0')}.html`, '<p>x</p>', cookie);
      expect(res.status).toBe(200);
    }
    const over = await putImage('one-more.png', PHOTO_PNG, cookie);
    expect(over.status).toBe(422);
    expect(((await over.json()) as RefusalBody).reasons).toContain('too_many_files');

    // Replacing an existing image at the cap would still be fine — prove the
    // refusal was the COUNT, not the kind, by replacing a text file instead.
    expect((await putText('f00.html', '<p>replaced</p>', cookie)).status).toBe(200);
  });
});

describe('images round-trip: Draft upload → sandboxed preview', () => {
  it('serves the uploaded bytes back byte-for-byte with no-cache and the sandbox CSP', async () => {
    const res = await getPreview('/photo.png', adaCookie);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('cache-control')).toBe('no-cache');
    expect(res.headers.get('content-security-policy')).toBe(CSP);
    expect(Array.from(new Uint8Array(await res.arrayBuffer()))).toEqual(Array.from(PHOTO_PNG));
  });

  it('keeps HTML in the preview no-cache too (a Draft edit shows on the next refresh)', async () => {
    expect((await putText('index.html', INDEX_HTML, adaCookie)).status).toBe(200);
    const res = await getPreview('/', adaCookie);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('no-cache');
    expect(res.headers.get('content-security-policy')).toBe(CSP);
  });
});

describe('images round-trip: live serving with the short max-age', () => {
  beforeAll(async () => {
    // Hand-insert the Revision and set the live pointer — the exact rows the
    // Publish flow (a parallel slice) will create — so live serving is proven
    // end to end without it.
    const adaId = await h.crewMemberIdByUsername('ada');
    const revisionId = await seedRevision(adaId, [
      { path: 'index.html', content: Buffer.from(INDEX_HTML) },
      { path: 'photo.png', content: PHOTO_PNG },
    ]);
    const now = new Date();
    await h.db
      .update(crewMember)
      .set({
        slug: 'ada-pics',
        slug_claimed_at: now,
        slug_verified_at: now,
        live_revision_id: revisionId,
      })
      .where(eq(crewMember.id, adaId));
  });

  it('serves the image byte-for-byte with public, max-age=300', async () => {
    const res = await getServed('/photo.png', 'ada-pics.codeclub.wales');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('cache-control')).toBe('public, max-age=300');
    expect(Array.from(new Uint8Array(await res.arrayBuffer()))).toEqual(Array.from(PHOTO_PNG));
  });

  it('answers HEAD for the image with the same headers and no body', async () => {
    const res = await getServed('/photo.png', 'ada-pics.codeclub.wales', { method: 'HEAD' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('cache-control')).toBe('public, max-age=300');
    expect(await res.text()).toBe('');
  });

  it('keeps live HTML no-cache (takedowns and rollbacks bite immediately)', async () => {
    const res = await getServed('/', 'ada-pics.codeclub.wales');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('no-cache');
    expect(await res.text()).toBe(INDEX_HTML);
  });
});

describe('placeholder: club-branded, reason-free, identical for every dark subdomain', () => {
  beforeAll(async () => {
    // ben: claimed a slug but never published; cai: has a Revision but no live
    // pointer (unpublished). Together with a never-claimed name, all three
    // dark cases must be indistinguishable from outside.
    expect((await postJoin({ username: 'ben', password: PASSWORD })).status).toBe(201);
    await h.admitByUsername('ben');
    const benId = await h.crewMemberIdByUsername('ben');
    await h.db
      .update(crewMember)
      .set({ slug: 'ben-builds', slug_claimed_at: new Date() })
      .where(eq(crewMember.id, benId));

    expect((await postJoin({ username: 'cai', password: PASSWORD })).status).toBe(201);
    await h.admitByUsername('cai');
    const caiId = await h.crewMemberIdByUsername('cai');
    await seedRevision(caiId, [{ path: 'index.html', content: Buffer.from('<h1>gone</h1>') }]);
    await h.db
      .update(crewMember)
      .set({ slug: 'cai-town', slug_claimed_at: new Date() })
      .where(eq(crewMember.id, caiId));
  });

  it('serves ONE identical page (200, no-cache) for unknown, never-published, and unpublished', async () => {
    const hosts = [
      'nobody.codeclub.wales', // never claimed by anyone
      'ben-builds.codeclub.wales', // claimed, never published
      'cai-town.codeclub.wales', // a Revision exists, but no live pointer
    ];
    const bodies: string[] = [];
    for (const host of hosts) {
      const res = await getServed('/', host);
      expect(res.status, `expected 200 for ${host}`).toBe(200);
      expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
      expect(res.headers.get('cache-control')).toBe('no-cache');
      bodies.push(await res.text());
    }
    expect(bodies[1]).toBe(bodies[0]);
    expect(bodies[2]).toBe(bodies[0]);
  });

  it('is club-branded and gives no reason', async () => {
    const res = await getServed('/', 'nobody.codeclub.wales');
    const body = await res.text();

    // Branded: the club's name, a way home, and the coral/gold/sage palette.
    expect(body).toContain('Code Club Wales');
    expect(body).toContain('https://codeclub.wales');
    for (const hex of ['#f96167', '#f9e795', '#5a7d65']) {
      expect(body.toLowerCase(), `expected the palette colour ${hex}`).toContain(hex);
    }

    // Self-contained: inline styles only, nothing fetched from anywhere else.
    expect(body).not.toMatch(/<link|<script|https?:\/\/fonts|@import/i);

    // Reason-free: never a hint of WHY the subdomain is dark.
    expect(body).not.toMatch(/unclaimed|unpublished|error|404|not found|revision/i);
  });
});
