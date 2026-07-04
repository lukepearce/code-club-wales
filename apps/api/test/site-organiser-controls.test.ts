import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PLACEHOLDER_HTML } from '../src/site-placeholder';
import { setupTestApp, type TestHarness, TURNSTILE_VALID_TOKEN } from './harness';

/**
 * Organiser post-verification controls slice — the safety net once instant
 * publishing exists, over real HTTP against an ephemeral Postgres.
 *
 * The publish FEED lists recent Publishes newest first, flagging entries
 * whose Revision added images over the member's previous one (the riskiest
 * class of change). ROLLBACK re-points live at an earlier Revision of the
 * member's OWN history — no-cache serving means visitors see it on the very
 * next request, and the member's Draft is untouched. UNPUBLISH is the trust
 * reset: placeholder served AND slug_verified_at cleared, so the next Publish
 * re-enters Verification. RELEASE-SLUG frees the name (back to unclaimed,
 * Draft kept, static denylist untouched) — distinct from reject, which keeps
 * the name. The public GET /api/crew only ever advertises live members.
 */

const PASSWORD = 'correct-horse-battery';

const ADA_INDEX_V1 = '<!doctype html><title>Ada</title><h1>Ada v1</h1>';
const ADA_INDEX_V2 = '<!doctype html><title>Ada</title><h1>Ada v2</h1>';
const BRYN_INDEX = '<!doctype html><title>Bryn</title><h1>Bryn den</h1>';
// Not a decodable PNG — nothing sniffs content, so any bytes round-trip.
const CAT_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02, 0x03]);

let h: TestHarness;
let organiserCookie: string;
let adaCookie: string;
let brynCookie: string;
let adaUserId: string;
let brynUserId: string;

beforeAll(async () => {
  h = await setupTestApp({ organiserUsernames: ['orla'] });
  organiserCookie = await joinAdmittedSignedIn('orla');
  adaCookie = await joinAdmittedSignedIn('ada');
  brynCookie = await joinAdmittedSignedIn('bryn');
  adaUserId = await h.userIdByUsername('ada');
  brynUserId = await h.userIdByUsername('bryn');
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

function putImage(path: string, bytes: Buffer, cookie: string): Promise<Response> {
  return h.request(`/api/site/draft/files/${encodeURIComponent(path)}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/octet-stream', cookie },
    body: new Uint8Array(bytes),
  });
}

function publish(body: Record<string, unknown>, cookie: string): Promise<Response> {
  return h.request('/api/site/publish', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify(body),
  });
}

function verify(userId: string, cookie: string): Promise<Response> {
  return h.request(`/api/site/verifications/${userId}/verify`, {
    method: 'POST',
    headers: { cookie },
  });
}

function listPending(cookie: string): Promise<Response> {
  return h.request('/api/site/verifications/pending', { headers: { cookie } });
}

function getFeed(cookie?: string): Promise<Response> {
  return h.request('/api/site/feed', cookie ? { headers: { cookie } } : undefined);
}

function getRevisions(userId: string, cookie?: string): Promise<Response> {
  return h.request(
    `/api/site/members/${userId}/revisions`,
    cookie ? { headers: { cookie } } : undefined,
  );
}

function rollback(userId: string, revisionId: string, cookie?: string): Promise<Response> {
  return h.request(`/api/site/members/${userId}/rollback`, {
    method: 'POST',
    headers: cookie
      ? { 'content-type': 'application/json', cookie }
      : { 'content-type': 'application/json' },
    body: JSON.stringify({ revisionId }),
  });
}

function unpublish(userId: string, cookie?: string): Promise<Response> {
  return h.request(`/api/site/members/${userId}/unpublish`, {
    method: 'POST',
    headers: cookie ? { cookie } : {},
  });
}

function releaseSlug(userId: string, cookie?: string): Promise<Response> {
  return h.request(`/api/site/members/${userId}/release-slug`, {
    method: 'POST',
    headers: cookie ? { cookie } : {},
  });
}

function getCrew(): Promise<Response> {
  return h.request('/api/crew');
}

/** A wildcard-serving request, Host set by hand like a real subdomain visit. */
function serve(path: string, host: string): Promise<Response> {
  return h.request(path, { headers: { host } });
}

// --- response shapes ------------------------------------------------------------

interface FeedBody {
  ok: boolean;
  feed: Array<{
    revisionId: string;
    userId: string;
    memberLabel: string;
    slug: string | null;
    publishedAt: string;
    imagesAdded: number;
    isLive: boolean;
    isPending: boolean;
  }>;
}

interface RevisionsBody {
  ok: boolean;
  revisions: Array<{
    revisionId: string;
    createdAt: string;
    fileCount: number;
    isLive: boolean;
    isPending: boolean;
  }>;
}

interface CrewBody {
  ok: boolean;
  crew: Array<{ displayName: string; slug: string }>;
}

interface ErrorBody {
  ok: boolean;
  error?: string;
  message?: string;
}

interface SiteBody {
  ok: boolean;
  site: {
    status: string;
    slug: string | null;
    slugClaimedAt: string | null;
    slugVerifiedAt: string | null;
    publishable: boolean;
    pendingRevisionId: string | null;
    liveRevisionId: string | null;
  };
}

async function siteOf(cookie: string): Promise<SiteBody['site']> {
  const res = await h.request('/api/site', { headers: { cookie } });
  expect(res.status).toBe(200);
  return ((await res.json()) as SiteBody).site;
}

async function feedOf(cookie: string): Promise<FeedBody['feed']> {
  const res = await getFeed(cookie);
  expect(res.status).toBe(200);
  return ((await res.json()) as FeedBody).feed;
}

async function crewSlugs(): Promise<string[]> {
  const res = await getCrew();
  expect(res.status).toBe(200);
  return ((await res.json()) as CrewBody).crew.map((m) => m.slug);
}

async function publishedRevisionId(res: Response): Promise<string> {
  expect(res.status).toBe(200);
  const body = (await res.json()) as { revisionId?: string };
  expect(body.revisionId).toBeTruthy();
  return body.revisionId ?? '';
}

// Ada's history, built across the suites below.
let adaRev1: string;
let adaRev2: string;
// Bryn's first (pending, then verified) Revision.
let brynRev1: string;

describe('organiser gating', () => {
  it('refuses anonymous callers and plain members with 403 on every control', async () => {
    expect((await getFeed()).status).toBe(403);
    expect((await getRevisions(adaUserId)).status).toBe(403);
    expect((await rollback(adaUserId, 'anything')).status).toBe(403);
    expect((await unpublish(adaUserId)).status).toBe(403);
    expect((await releaseSlug(adaUserId)).status).toBe(403);

    expect((await getFeed(adaCookie)).status).toBe(403);
    expect((await getRevisions(adaUserId, adaCookie)).status).toBe(403);
    expect((await rollback(adaUserId, 'anything', adaCookie)).status).toBe(403);
    expect((await unpublish(adaUserId, adaCookie)).status).toBe(403);
    expect((await releaseSlug(adaUserId, adaCookie)).status).toBe(403);
  });

  it('answers 404 for an unknown member to the Organiser', async () => {
    expect((await getRevisions('no-such-user', organiserCookie)).status).toBe(404);
    expect(
      (await rollback('no-such-user', '00000000-0000-4000-8000-000000000000', organiserCookie))
        .status,
    ).toBe(404);
    expect((await unpublish('no-such-user', organiserCookie)).status).toBe(404);
    expect((await releaseSlug('no-such-user', organiserCookie)).status).toBe(404);
  });
});

describe('publish feed', () => {
  beforeAll(async () => {
    // Ada: first Publish (text only) → verified live; second Publish adds an
    // image → instant live. Bryn: first Publish, left AWAITING verification.
    expect((await putText('index.html', ADA_INDEX_V1, adaCookie)).status).toBe(200);
    adaRev1 = await publishedRevisionId(await publish({ slug: 'ada-world' }, adaCookie));
    expect((await verify(adaUserId, organiserCookie)).status).toBe(200);

    expect((await putText('index.html', ADA_INDEX_V2, adaCookie)).status).toBe(200);
    expect((await putImage('cat.png', CAT_PNG, adaCookie)).status).toBe(200);
    adaRev2 = await publishedRevisionId(await publish({}, adaCookie));

    expect((await putText('index.html', BRYN_INDEX, brynCookie)).status).toBe(200);
    brynRev1 = await publishedRevisionId(await publish({ slug: 'bryn-den' }, brynCookie));
  });

  it('lists recent Publishes newest first with member, slug, and lifecycle flags', async () => {
    const feed = await feedOf(organiserCookie);
    expect(feed.map((e) => e.revisionId)).toEqual([brynRev1, adaRev2, adaRev1]);

    const bryn = feed[0];
    expect(bryn).toMatchObject({
      userId: brynUserId,
      memberLabel: 'bryn',
      slug: 'bryn-den',
      isLive: false,
      isPending: true,
    });
    expect(bryn?.publishedAt).toBeTruthy();

    const adaLatest = feed[1];
    expect(adaLatest).toMatchObject({
      userId: adaUserId,
      memberLabel: 'ada',
      slug: 'ada-world',
      isLive: true,
      isPending: false,
    });

    // The superseded first Revision stays in the feed — it is the audit trail.
    expect(feed[2]).toMatchObject({ isLive: false, isPending: false });
  });

  it("flags the Publish that ADDED an image over the member's previous Revision", async () => {
    const feed = await feedOf(organiserCookie);
    expect(feed.find((e) => e.revisionId === adaRev2)?.imagesAdded).toBe(1);
    // The first Revision had no images; Bryn's has none either.
    expect(feed.find((e) => e.revisionId === adaRev1)?.imagesAdded).toBe(0);
    expect(feed.find((e) => e.revisionId === brynRev1)?.imagesAdded).toBe(0);
  });

  it('does not flag a re-publish whose image was already in the previous Revision', async () => {
    // Ada publishes again — cat.png is still in the Draft, but it was in the
    // PREVIOUS Revision too, so nothing new is flagged.
    const rev3 = await publishedRevisionId(await publish({}, adaCookie));
    const feed = await feedOf(organiserCookie);
    expect(feed[0]?.revisionId).toBe(rev3);
    expect(feed[0]?.imagesAdded).toBe(0);

    // Return live to rev2 territory for the rollback suite: the history now
    // reads rev1 → rev2 → rev3 with rev3 live.
    expect(feed.find((e) => e.revisionId === rev3)?.isLive).toBe(true);
  });
});

describe('rollback: live ← an earlier Revision', () => {
  it("lists the member's Revision history, newest first, with file counts", async () => {
    const res = await getRevisions(adaUserId, organiserCookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as RevisionsBody;
    expect(body.revisions.length).toBe(3);
    // Newest first; the latest is live.
    expect(body.revisions[0]?.isLive).toBe(true);
    expect(body.revisions[2]?.revisionId).toBe(adaRev1);
    // rev1 froze index.html only; rev2 froze index.html + cat.png.
    expect(body.revisions[2]?.fileCount).toBe(1);
    expect(body.revisions.find((r) => r.revisionId === adaRev2)?.fileCount).toBe(2);
  });

  it('re-points live and visitors see the earlier content on the very next request', async () => {
    // Before: the live site serves the latest content.
    expect(await (await serve('/', 'ada-world.codeclub.wales')).text()).toBe(ADA_INDEX_V2);

    expect((await rollback(adaUserId, adaRev1, organiserCookie)).status).toBe(200);

    // No CDN caching in v1 — the rollback bites immediately.
    const index = await serve('/', 'ada-world.codeclub.wales');
    expect(index.status).toBe(200);
    expect(await index.text()).toBe(ADA_INDEX_V1);
    // rev1 never had the image: a live site's missing file is the friendly 404.
    expect((await serve('/cat.png', 'ada-world.codeclub.wales')).status).toBe(404);

    const site = await siteOf(adaCookie);
    expect(site.status).toBe('live');
    expect(site.liveRevisionId).toBe(adaRev1);
  });

  it("leaves the member's Draft untouched", async () => {
    const res = await h.request('/api/site/draft', { headers: { cookie: adaCookie } });
    const files = ((await res.json()) as { files: Array<{ path: string; content?: string }> })
      .files;
    expect(files.find((f) => f.path === 'index.html')?.content).toBe(ADA_INDEX_V2);
    expect(files.find((f) => f.path === 'cat.png')).toBeDefined();
  });

  it("refuses a Revision that is not the member's own — malformed, unknown, or another member's — with one 404", async () => {
    expect((await rollback(adaUserId, 'not-a-uuid', organiserCookie)).status).toBe(404);
    expect(
      (await rollback(adaUserId, '00000000-0000-4000-8000-000000000000', organiserCookie)).status,
    ).toBe(404);
    // Bryn's Revision exists, but it is not Ada's history.
    expect((await rollback(adaUserId, brynRev1, organiserCookie)).status).toBe(404);
    // None of those moved the live pointer.
    expect((await siteOf(adaCookie)).liveRevisionId).toBe(adaRev1);
  });

  it('refuses a rollback for a member with no live site (409 not_live)', async () => {
    // Bryn is awaiting verification, not live.
    const res = await rollback(brynUserId, brynRev1, organiserCookie);
    expect(res.status).toBe(409);
    expect(((await res.json()) as ErrorBody).error).toBe('not_live');
  });

  it('refuses a rollback body without a revisionId (400)', async () => {
    const res = await h.request(`/api/site/members/${adaUserId}/rollback`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: organiserCookie },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });
});

describe('unpublish: the trust reset', () => {
  beforeAll(async () => {
    // Bryn goes live first — unpublish only means anything for a live site.
    expect((await verify(brynUserId, organiserCookie)).status).toBe(200);
    expect(await (await serve('/', 'bryn-den.codeclub.wales')).text()).toBe(BRYN_INDEX);
  });

  it('advertises both live members on the public Crew list before the takedown', async () => {
    const res = await getCrew();
    expect(res.status).toBe(200);
    const body = (await res.json()) as CrewBody;
    expect(body.crew).toEqual([
      { displayName: 'ada', slug: 'ada-world' },
      { displayName: 'bryn', slug: 'bryn-den' },
    ]);
  });

  it('serves the placeholder and clears the verified stamp; name and Draft are kept', async () => {
    expect((await unpublish(brynUserId, organiserCookie)).status).toBe(200);

    // Off the air on the very next request: the one neutral placeholder,
    // indistinguishable from never-published (no reason leaked).
    const served = await serve('/', 'bryn-den.codeclub.wales');
    expect(served.status).toBe(200);
    expect(await served.text()).toBe(PLACEHOLDER_HTML);

    const site = await siteOf(brynCookie);
    expect(site.status).toBe('building');
    expect(site.slug).toBe('bryn-den');
    expect(site.slugClaimedAt).toBeTruthy();
    expect(site.slugVerifiedAt).toBeNull();
    expect(site.liveRevisionId).toBeNull();
    expect(site.pendingRevisionId).toBeNull();
  });

  it('drops the member from the public Crew list — nothing not-live is ever advertised', async () => {
    expect(await crewSlugs()).toEqual(['ada-world']);
  });

  it("sends the member's next Publish back through Verification", async () => {
    const res = await publish({}, brynCookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status?: string };
    expect(body.status).toBe('awaiting_verification');

    // Really in the queue — and still not advertised.
    const queue = (await (await listPending(organiserCookie)).json()) as {
      pending: Array<{ userId: string }>;
    };
    expect(queue.pending.find((p) => p.userId === brynUserId)).toBeDefined();
    expect(await crewSlugs()).toEqual(['ada-world']);
  });

  it('refuses an unpublish when the member is not live (409 not_live)', async () => {
    // Bryn is now awaiting verification again.
    const res = await unpublish(brynUserId, organiserCookie);
    expect(res.status).toBe(409);
    expect(((await res.json()) as ErrorBody).error).toBe('not_live');
  });
});

describe('release-slug: frees the name, keeps the Draft', () => {
  it('returns the member to unclaimed with every stamp and pointer cleared', async () => {
    // Works from any claimed state — Bryn is awaiting verification right now.
    expect((await releaseSlug(brynUserId, organiserCookie)).status).toBe(200);

    const site = await siteOf(brynCookie);
    expect(site).toMatchObject({
      status: 'unclaimed',
      slug: null,
      slugClaimedAt: null,
      slugVerifiedAt: null,
      pendingRevisionId: null,
      liveRevisionId: null,
    });

    // The Draft survives — the member lost the name, never the site.
    const draft = await h.request('/api/site/draft', { headers: { cookie: brynCookie } });
    const files = ((await draft.json()) as { files: Array<{ path: string; content?: string }> })
      .files;
    expect(files.find((f) => f.path === 'index.html')?.content).toBe(BRYN_INDEX);

    // The freed subdomain is dark: the same neutral placeholder as unclaimed.
    expect(await (await serve('/', 'bryn-den.codeclub.wales')).text()).toBe(PLACEHOLDER_HTML);
    // Dropped from the pending queue and never advertised.
    const queue = (await (await listPending(organiserCookie)).json()) as {
      pending: Array<{ userId: string }>;
    };
    expect(queue.pending.find((p) => p.userId === brynUserId)).toBeUndefined();
  });

  it('frees the name for anyone to claim — release is not a denylist entry', async () => {
    const celynCookie = await joinAdmittedSignedIn('celyn');
    const res = await h.request('/api/slug/claim', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: celynCookie },
      body: JSON.stringify({ slug: 'bryn-den' }),
    });
    expect(res.status).toBe(200);
  });

  it('leaves the static reserved denylist untouched', async () => {
    const dilysCookie = await joinAdmittedSignedIn('dilys');
    const res = await h.request('/api/slug/claim', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: dilysCookie },
      body: JSON.stringify({ slug: 'my' }),
    });
    expect(res.status).toBe(422);
    expect(((await res.json()) as ErrorBody).error).toBe('reserved');
  });

  it('refuses a release for an unclaimed member (409 not_claimed)', async () => {
    const res = await releaseSlug(brynUserId, organiserCookie);
    expect(res.status).toBe(409);
    expect(((await res.json()) as ErrorBody).error).toBe('not_claimed');
  });

  it("keeps the released member's Publishes in the feed with a null slug (audit trail)", async () => {
    const feed = await feedOf(organiserCookie);
    const brynEntries = feed.filter((e) => e.userId === brynUserId);
    expect(brynEntries.length).toBe(2);
    for (const entry of brynEntries) {
      expect(entry.slug).toBeNull();
      expect(entry.isLive).toBe(false);
      expect(entry.isPending).toBe(false);
    }
  });
});
