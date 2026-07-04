import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crewMember } from '../src/db/schema';
import { PLACEHOLDER_HTML } from '../src/site-placeholder';
import { setupTestApp, type TestHarness, TURNSTILE_VALID_TOKEN } from './harness';

/**
 * Publish + Verification rewire slice — the full Personal-site lifecycle over
 * real HTTP: unclaimed → building → awaiting verification → live.
 *
 * Publish freezes the Draft into an immutable Revision; when the member has
 * no slug the claim step is EMBEDDED in the publish flow with the exact
 * /api/slug/claim error contract. A first Publish (and the first after a
 * trust reset) enters the Organiser's Verification queue as the PENDING
 * Revision — the queue is fed by pending Revisions only, never by claims.
 * The Organiser reviews the frozen snapshot (Draft edits after Publish change
 * nothing under review): verify puts it live (live ← pending +
 * slug_verified_at, served at `<slug>.codeclub.wales`); reject keeps the name
 * AND the Draft, returning the member to building. Later Publishes re-point
 * the live Revision instantly. These tests drive the real Hono app + Better
 * Auth against an ephemeral Postgres, including end-to-end wildcard serving
 * via hand-set Host headers.
 */

const PASSWORD = 'correct-horse-battery';

const ADA_INDEX_V1 = '<!doctype html><title>Ada</title><h1>Ada v1</h1>';
const ADA_INDEX_V2 = '<!doctype html><title>Ada</title><h1>Ada v2</h1>';
const ADA_INDEX_V3 = '<!doctype html><title>Ada</title><h1>Ada v3</h1>';
const ADA_CSS = 'h1 { color: rebeccapurple; }';
const RHYS_INDEX = '<!doctype html><title>Rhys</title><h1>Rhys draft</h1>';

let h: TestHarness;
let adaCookie: string;
let organiserCookie: string;
let adaUserId: string;

beforeAll(async () => {
  h = await setupTestApp({ organiserUsernames: ['orla'] });
  organiserCookie = await joinAdmittedSignedIn('orla');
  adaCookie = await joinAdmittedSignedIn('ada');
  adaUserId = await h.userIdByUsername('ada');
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

function getSite(cookie?: string): Promise<Response> {
  return h.request('/api/site', { headers: cookie ? { cookie } : {} });
}

function publish(body: Record<string, unknown>, cookie?: string): Promise<Response> {
  return h.request('/api/site/publish', {
    method: 'POST',
    headers: cookie
      ? { 'content-type': 'application/json', cookie }
      : { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function listPending(cookie?: string): Promise<Response> {
  return h.request('/api/site/verifications/pending', cookie ? { headers: { cookie } } : undefined);
}

function verify(userId: string, cookie?: string): Promise<Response> {
  return h.request(`/api/site/verifications/${userId}/verify`, {
    method: 'POST',
    headers: cookie ? { cookie } : {},
  });
}

function reject(userId: string, cookie?: string): Promise<Response> {
  return h.request(`/api/site/verifications/${userId}/reject`, {
    method: 'POST',
    headers: cookie ? { cookie } : {},
  });
}

/** Mint a Revision preview token as the Organiser, then fetch the index the
 * way the sandboxed iframe does: token in the path, no cookie. */
async function revisionPreview(revisionId: string, cookie: string): Promise<Response> {
  const minted = await h.request(`/api/site/revisions/${revisionId}/preview-token`, {
    headers: { cookie },
  });
  expect(minted.status, 'expected 200 minting a Revision preview token').toBe(200);
  const { token } = (await minted.json()) as { token: string };
  return h.request(`/api/site/revisions/${revisionId}/preview/${token}/`);
}

/** A wildcard-serving request, Host set by hand like a real subdomain visit. */
function serve(path: string, host: string): Promise<Response> {
  return h.request(path, { headers: { host } });
}

// --- response shapes ------------------------------------------------------------

interface SiteBody {
  ok: boolean;
  site: {
    status: 'unclaimed' | 'building' | 'awaiting_verification' | 'live';
    slug: string | null;
    slugClaimedAt: string | null;
    slugVerifiedAt: string | null;
    publishable: boolean;
    pendingRevisionId: string | null;
    liveRevisionId: string | null;
  };
}

interface PublishBody {
  ok: boolean;
  status?: string;
  revisionId?: string;
  slug?: string;
  error?: string;
  reasons?: string[];
  message?: string;
}

interface PendingBody {
  ok: boolean;
  pending: Array<{
    userId: string;
    username: string | null;
    displayName: string;
    slug: string;
    revisionId: string;
    publishRequestedAt: string;
  }>;
}

async function siteOf(cookie: string): Promise<SiteBody['site']> {
  const res = await getSite(cookie);
  expect(res.status).toBe(200);
  return ((await res.json()) as SiteBody).site;
}

// --- tests ------------------------------------------------------------------------

describe('site lifecycle: signed out', () => {
  it('refuses the own-state read and publish with 401', async () => {
    expect((await getSite()).status).toBe(401);
    expect((await publish({})).status).toBe(401);
  });
});

describe('site lifecycle: the own-state view', () => {
  it('starts unclaimed and unpublishable, then publishable once index.html exists', async () => {
    const before = await siteOf(adaCookie);
    expect(before).toMatchObject({
      status: 'unclaimed',
      slug: null,
      slugClaimedAt: null,
      slugVerifiedAt: null,
      publishable: false,
      pendingRevisionId: null,
      liveRevisionId: null,
    });

    expect((await putText('index.html', ADA_INDEX_V1, adaCookie)).status).toBe(200);
    expect((await putText('style.css', ADA_CSS, adaCookie)).status).toBe(200);

    const after = await siteOf(adaCookie);
    expect(after.publishable).toBe(true);
    expect(after.status).toBe('unclaimed');
  });
});

describe('publish: the embedded claim (no slug yet)', () => {
  it('refuses a slugless publish with 422 slug_required — the claim step is required', async () => {
    const res = await publish({}, adaCookie);
    expect(res.status).toBe(422);
    expect(((await res.json()) as PublishBody).error).toBe('slug_required');
  });

  it('surfaces the exact claim error contract: invalid_slug / reserved / slug_taken', async () => {
    const invalid = await publish({ slug: 'Bad_Slug!' }, adaCookie);
    expect(invalid.status).toBe(422);
    const invalidBody = (await invalid.json()) as PublishBody;
    expect(invalidBody.error).toBe('invalid_slug');
    expect(invalidBody.reasons).toContain('invalid_format');

    const reserved = await publish({ slug: 'my' }, adaCookie);
    expect(reserved.status).toBe(422);
    expect(((await reserved.json()) as PublishBody).error).toBe('reserved');

    // A name another member already holds is taken, not reserved.
    const benCookie = await joinAdmittedSignedIn('ben');
    const claimed = await h.request('/api/slug/claim', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: benCookie },
      body: JSON.stringify({ slug: 'ben-town' }),
    });
    expect(claimed.status).toBe(200);
    const taken = await publish({ slug: 'ben-town' }, adaCookie);
    expect(taken.status).toBe(409);
    expect(((await taken.json()) as PublishBody).error).toBe('slug_taken');

    // None of the refusals claimed anything.
    expect((await siteOf(adaCookie)).slug).toBeNull();
  });

  it('claims (normalised) + publishes in one step: first Publish freezes a pending Revision', async () => {
    const res = await publish({ slug: '  Ada-World ' }, adaCookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as PublishBody;
    expect(body.ok).toBe(true);
    expect(body.status).toBe('awaiting_verification');
    expect(body.slug).toBe('ada-world');
    expect(body.revisionId).toBeTruthy();

    const site = await siteOf(adaCookie);
    expect(site.status).toBe('awaiting_verification');
    expect(site.slug).toBe('ada-world');
    expect(site.slugClaimedAt).toBeTruthy();
    expect(site.slugVerifiedAt).toBeNull();
    expect(site.pendingRevisionId).toBe(body.revisionId);
    expect(site.liveRevisionId).toBeNull();
  });

  it('does not serve the site while it awaits Verification — the neutral placeholder, no reason', async () => {
    const res = await serve('/', 'ada-world.codeclub.wales');
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(PLACEHOLDER_HTML);
  });
});

describe('verification queue: fed by pending Revisions', () => {
  let firstRevisionId: string;

  it("lists ada's pending Revision with the id the preview needs", async () => {
    const res = await listPending(organiserCookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as PendingBody;
    const ada = body.pending.find((p) => p.userId === adaUserId);
    expect(ada).toBeDefined();
    expect(ada?.slug).toBe('ada-world');
    expect(ada?.revisionId).toBeTruthy();
    expect(ada?.publishRequestedAt).toBeTruthy();
    firstRevisionId = ada?.revisionId ?? '';
  });

  it('keeps the pending Revision frozen while the member goes on editing the Draft', async () => {
    expect((await putText('index.html', ADA_INDEX_V2, adaCookie)).status).toBe(200);

    // The Organiser's review preview still shows the frozen snapshot.
    const preview = await revisionPreview(firstRevisionId, organiserCookie);
    expect(preview.status).toBe(200);
    expect(await preview.text()).toBe(ADA_INDEX_V1);
  });

  it('re-publish while awaiting replaces the pending Revision (one queue entry, new snapshot)', async () => {
    const res = await publish({}, adaCookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as PublishBody;
    expect(body.status).toBe('awaiting_verification');
    expect(body.revisionId).not.toBe(firstRevisionId);

    const queue = (await (await listPending(organiserCookie)).json()) as PendingBody;
    const adaEntries = queue.pending.filter((p) => p.userId === adaUserId);
    expect(adaEntries.length).toBe(1);
    expect(adaEntries[0]?.revisionId).toBe(body.revisionId);

    // The replacement snapshot carries the edited Draft.
    const preview = await revisionPreview(adaEntries[0]?.revisionId ?? '', organiserCookie);
    expect(await preview.text()).toBe(ADA_INDEX_V2);
  });
});

describe('verify: the pending Revision goes live', () => {
  it('moves pending → live, stamps slug_verified_at, and the site serves end-to-end', async () => {
    const pendingBefore = (await siteOf(adaCookie)).pendingRevisionId;
    expect(pendingBefore).toBeTruthy();

    expect((await verify(adaUserId, organiserCookie)).status).toBe(200);

    const site = await siteOf(adaCookie);
    expect(site.status).toBe('live');
    expect(site.liveRevisionId).toBe(pendingBefore);
    expect(site.pendingRevisionId).toBeNull();
    expect(site.slugVerifiedAt).toBeTruthy();

    // Serving end-to-end via the wildcard host: the verified snapshot is on
    // the air, sibling files included.
    const index = await serve('/', 'ada-world.codeclub.wales');
    expect(index.status).toBe(200);
    expect(index.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(await index.text()).toBe(ADA_INDEX_V2);
    const css = await serve('/style.css', 'ada-world.codeclub.wales');
    expect(css.status).toBe(200);
    expect(await css.text()).toBe(ADA_CSS);

    // The queue is drained.
    const queue = (await (await listPending(organiserCookie)).json()) as PendingBody;
    expect(queue.pending.find((p) => p.userId === adaUserId)).toBeUndefined();
  });

  it('refuses a verify when nothing is pending (409 nothing_pending)', async () => {
    const res = await verify(adaUserId, organiserCookie);
    expect(res.status).toBe(409);
    expect(((await res.json()) as PublishBody).error).toBe('nothing_pending');
  });
});

describe('subsequent publishes: instant re-point, no re-review', () => {
  it('publishes straight to live and serves the new Revision immediately', async () => {
    expect((await putText('index.html', ADA_INDEX_V3, adaCookie)).status).toBe(200);

    const res = await publish({}, adaCookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as PublishBody;
    expect(body.status).toBe('live');

    const site = await siteOf(adaCookie);
    expect(site.status).toBe('live');
    expect(site.liveRevisionId).toBe(body.revisionId);
    expect(site.pendingRevisionId).toBeNull();

    // No CDN caching in v1 — the re-point bites on the very next request.
    const index = await serve('/', 'ada-world.codeclub.wales');
    expect(await index.text()).toBe(ADA_INDEX_V3);

    // Nothing entered the Verification queue.
    const queue = (await (await listPending(organiserCookie)).json()) as PendingBody;
    expect(queue.pending.find((p) => p.userId === adaUserId)).toBeUndefined();
  });
});

describe('reject: refuses the content, keeps the name and the Draft', () => {
  let rhysCookie: string;
  let rhysUserId: string;

  beforeAll(async () => {
    rhysCookie = await joinAdmittedSignedIn('rhys');
    rhysUserId = await h.userIdByUsername('rhys');
    expect((await putText('index.html', RHYS_INDEX, rhysCookie)).status).toBe(200);
    const res = await publish({ slug: 'rhys-place' }, rhysCookie);
    expect(res.status).toBe(200);
  });

  it('returns the member to building with slug and Draft intact, site not live', async () => {
    expect((await reject(rhysUserId, organiserCookie)).status).toBe(200);

    const site = await siteOf(rhysCookie);
    expect(site.status).toBe('building');
    expect(site.slug).toBe('rhys-place');
    expect(site.slugClaimedAt).toBeTruthy();
    expect(site.pendingRevisionId).toBeNull();
    expect(site.liveRevisionId).toBeNull();

    // The Draft survives untouched — the member returns to the editor.
    const draft = await h.request('/api/site/draft', { headers: { cookie: rhysCookie } });
    const files = ((await draft.json()) as { files: Array<{ path: string; content?: string }> })
      .files;
    expect(files.find((f) => f.path === 'index.html')?.content).toBe(RHYS_INDEX);

    // Nothing is on the air: the neutral placeholder, reason-free.
    const served = await serve('/', 'rhys-place.codeclub.wales');
    expect(served.status).toBe(200);
    expect(await served.text()).toBe(PLACEHOLDER_HTML);
  });

  it('refuses a second reject (409 nothing_pending) and lets the member re-enter Verification', async () => {
    const again = await reject(rhysUserId, organiserCookie);
    expect(again.status).toBe(409);
    expect(((await again.json()) as PublishBody).error).toBe('nothing_pending');

    // The next Publish re-enters the queue (building → awaiting_verification).
    const res = await publish({}, rhysCookie);
    expect(res.status).toBe(200);
    expect(((await res.json()) as PublishBody).status).toBe('awaiting_verification');
  });
});

describe('publish: the publish policy', () => {
  it('refuses a Draft with no index.html with 422 — and claims nothing as a side effect', async () => {
    const niaCookie = await joinAdmittedSignedIn('nia');
    expect((await putText('style.css', 'body { color: teal; }', niaCookie)).status).toBe(200);

    const res = await publish({ slug: 'nia-site' }, niaCookie);
    expect(res.status).toBe(422);
    const body = (await res.json()) as PublishBody;
    expect(body.error).toBe('not_publishable');
    expect(body.reasons).toContain('no_index');

    // The doomed publish did NOT grab the name.
    expect((await siteOf(niaCookie)).slug).toBeNull();
  });

  it('refuses an empty Draft with 422 (no_files)', async () => {
    const emrysCookie = await joinAdmittedSignedIn('emrys');
    const res = await publish({ slug: 'emrys-site' }, emrysCookie);
    expect(res.status).toBe(422);
    const body = (await res.json()) as PublishBody;
    expect(body.error).toBe('not_publishable');
    expect(body.reasons).toContain('no_files');
  });
});

describe('data mapping: old claimed-awaiting-verification rows read as building', () => {
  it('derives building for a pre-rewire row (slug + orphaned verified stamp, no pointers)', async () => {
    // Seed the OLD world by hand: the claim-time model stamped
    // slug_verified_at with no live Revision. The state derivation reads only
    // slug + pointers, so this row is claimed/building — nothing pending.
    const legacyCookie = await joinAdmittedSignedIn('legacy');
    const legacyId = await h.crewMemberIdByUsername('legacy');
    const now = new Date();
    await h.db
      .update(crewMember)
      .set({ slug: 'legacy-site', slug_claimed_at: now, slug_verified_at: now })
      .where(eq(crewMember.id, legacyId));

    const site = await siteOf(legacyCookie);
    expect(site.status).toBe('building');
    expect(site.slug).toBe('legacy-site');

    // Not in the queue, and not on the air.
    const queue = (await (await listPending(organiserCookie)).json()) as PendingBody;
    const legacyUserId = await h.userIdByUsername('legacy');
    expect(queue.pending.find((p) => p.userId === legacyUserId)).toBeUndefined();
    const served = await serve('/', 'legacy-site.codeclub.wales');
    expect(await served.text()).toBe(PLACEHOLDER_HTML);
  });
});

describe('verification routes: Organiser-gated', () => {
  it('refuses non-Organisers (and anonymous) with 403, unknown members with 404', async () => {
    // Anonymous.
    expect((await listPending()).status).toBe(403);
    expect((await verify(adaUserId)).status).toBe(403);
    expect((await reject(adaUserId)).status).toBe(403);

    // Signed in, but not an Organiser — including the member under review.
    expect((await listPending(adaCookie)).status).toBe(403);
    expect((await verify(adaUserId, adaCookie)).status).toBe(403);
    expect((await reject(adaUserId, adaCookie)).status).toBe(403);

    // The Organiser is allowed through the same guard; an unknown member 404s.
    expect((await listPending(organiserCookie)).status).toBe(200);
    expect((await verify('no-such-user', organiserCookie)).status).toBe(404);
    expect((await reject('no-such-user', organiserCookie)).status).toBe(404);
  });
});
