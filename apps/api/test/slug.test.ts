import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crewMember, user as userTable } from '../src/db/schema';
import { setupTestApp, type TestHarness, TURNSTILE_VALID_TOKEN } from './harness';

/**
 * Personal-site slug slice.
 *
 * A Crew member CLAIMS a slug (session-gated); the Organiser VERIFIES it before
 * it is advertised at `<slug>.codeclub.wales`. These integration tests drive the
 * real Hono app + Better Auth against an ephemeral Postgres and assert the
 * contract: signed-out 401; claim happy path (stamps slug + slug_claimed_at);
 * invalid format; reserved (incl. 'my' and 'alex-c'); duplicate slug; a second
 * claim by the same member refused; the Organiser verify + reject flows; and a
 * non-Organiser refused the Verification routes with 403.
 */

const ORGANISER_USERNAMES = ['orla'];
const PASSWORD = 'correct-horse-battery';

let h: TestHarness;
// The auto-admitted Organiser's session cookie, captured in beforeAll and reused
// to authenticate the Organiser-only Verification requests.
let organiserCookie = '';

beforeAll(async () => {
  h = await setupTestApp({ organiserUsernames: ORGANISER_USERNAMES });
  // The configured Organiser is flagged + auto-admitted in the join transaction,
  // so they can sign in immediately.
  expect((await postJoin({ username: 'orla', password: PASSWORD })).status).toBe(201);
  const signed = await signIn('orla', PASSWORD);
  expect(signed.status).toBe(200);
  organiserCookie = cookieFrom(signed);
  expect(organiserCookie).not.toBe('');
});

afterAll(async () => {
  await h.teardown();
});

// --- request helpers --------------------------------------------------------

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

/** Rebuild a Cookie header from a response's Set-Cookie list. */
function cookieFrom(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0] ?? '')
    .filter(Boolean)
    .join('; ');
}

/** Join + admit + sign in; returns the active member's session cookie. */
async function joinAdmittedSignedIn(username: string): Promise<string> {
  expect((await postJoin({ username, password: PASSWORD })).status).toBe(201);
  await h.admitByUsername(username);
  const signed = await signIn(username, PASSWORD);
  expect(signed.status).toBe(200);
  const cookie = cookieFrom(signed);
  expect(cookie).not.toBe('');
  return cookie;
}

function jsonHeaders(cookie?: string): Record<string, string> {
  return cookie
    ? { 'content-type': 'application/json', cookie }
    : { 'content-type': 'application/json' };
}

function getMySlug(cookie?: string): Promise<Response> {
  return h.request('/api/slug', { headers: cookie ? { cookie } : {} });
}

function claimSlug(body: Record<string, unknown>, cookie?: string): Promise<Response> {
  return h.request('/api/slug/claim', {
    method: 'POST',
    headers: jsonHeaders(cookie),
    body: JSON.stringify(body),
  });
}

function listPending(cookie?: string): Promise<Response> {
  return h.request(
    '/api/slug/verifications/pending',
    cookie ? { headers: { cookie } } : undefined,
  );
}

function verify(userId: string, cookie?: string): Promise<Response> {
  return h.request(`/api/slug/verifications/${userId}/verify`, {
    method: 'POST',
    headers: cookie ? { cookie } : {},
  });
}

function reject(userId: string, cookie?: string): Promise<Response> {
  return h.request(`/api/slug/verifications/${userId}/reject`, {
    method: 'POST',
    headers: cookie ? { cookie } : {},
  });
}

async function memberByUsername(username: string) {
  const userRows = await h.db
    .select({ id: userTable.id })
    .from(userTable)
    .where(eq(userTable.username, username))
    .limit(1);
  const found = userRows[0];
  if (!found) return undefined;
  const memberRows = await h.db
    .select()
    .from(crewMember)
    .where(eq(crewMember.user_id, found.id))
    .limit(1);
  return memberRows[0];
}

// --- response shapes --------------------------------------------------------

interface PersonalSiteResponse {
  ok: boolean;
  personalSite: {
    slug: string | null;
    slugClaimedAt: string | null;
    slugVerifiedAt: string | null;
    status: 'unclaimed' | 'awaiting_verification' | 'verified';
  };
}
interface ClaimResponse {
  ok: boolean;
  slug?: string;
  slugClaimedAt?: string;
  error?: string;
  reasons?: string[];
  message?: string;
}
interface PendingResponse {
  ok: boolean;
  pending: Array<{
    userId: string;
    username: string | null;
    displayUsername: string | null;
    displayName: string;
    slug: string;
    slugClaimedAt: string | null;
  }>;
}

// --- tests ------------------------------------------------------------------

describe('slug: signed out', () => {
  it('refuses the own-state read and the claim with 401 when there is no session', async () => {
    expect((await getMySlug()).status).toBe(401);

    const claim = await claimSlug({ slug: 'cool-site' });
    expect(claim.status).toBe(401);
    expect(((await claim.json()) as ClaimResponse).error).toBe('unauthenticated');
  });
});

describe('slug: claim', () => {
  it('claims a slug: stamps slug + slug_claimed_at; state becomes awaiting_verification', async () => {
    const cookie = await joinAdmittedSignedIn('ada');

    // Before: unclaimed.
    const before = await getMySlug(cookie);
    expect(before.status).toBe(200);
    expect(((await before.json()) as PersonalSiteResponse).personalSite.status).toBe('unclaimed');

    const res = await claimSlug({ slug: 'ada-games' }, cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as ClaimResponse;
    expect(body.ok).toBe(true);
    expect(body.slug).toBe('ada-games');
    expect(body.slugClaimedAt).toBeTruthy();

    // DB: slug + slug_claimed_at stamped, not yet verified.
    const member = await memberByUsername('ada');
    expect(member?.slug).toBe('ada-games');
    expect(member?.slug_claimed_at).not.toBeNull();
    expect(member?.slug_verified_at).toBeNull();

    // Own-state read now reports awaiting verification.
    const after = (await (await getMySlug(cookie)).json()) as PersonalSiteResponse;
    expect(after.personalSite.status).toBe('awaiting_verification');
    expect(after.personalSite.slug).toBe('ada-games');
  });

  it('normalises the claim (trims + lowercases) before persisting', async () => {
    const cookie = await joinAdmittedSignedIn('ben');
    const res = await claimSlug({ slug: '  Ben-Builds  ' }, cookie);
    expect(res.status).toBe(200);
    expect((await res.json() as ClaimResponse).slug).toBe('ben-builds');
    expect((await memberByUsername('ben'))?.slug).toBe('ben-builds');
  });

  it('rejects an invalid slug format with 422 invalid_slug', async () => {
    const cookie = await joinAdmittedSignedIn('bob');
    const res = await claimSlug({ slug: 'Bad_Slug!' }, cookie);
    expect(res.status).toBe(422);
    const body = (await res.json()) as ClaimResponse;
    expect(body.error).toBe('invalid_slug');
    expect(body.reasons).toContain('invalid_format');
    // Nothing stamped.
    expect((await memberByUsername('bob'))?.slug).toBeNull();
  });

  it("rejects reserved slugs ('my' and 'alex-c') with 422 reserved", async () => {
    const cookie = await joinAdmittedSignedIn('cara');
    for (const slug of ['my', 'alex-c']) {
      const res = await claimSlug({ slug }, cookie);
      expect(res.status).toBe(422);
      const body = (await res.json()) as ClaimResponse;
      expect(body.error).toBe('reserved');
      expect(body.reasons).toContain('reserved');
    }
    // Still unclaimed after the reserved attempts.
    expect((await memberByUsername('cara'))?.slug).toBeNull();
  });

  it('rejects a slug already held by another member with 409 slug_taken (case-insensitive)', async () => {
    const owner = await joinAdmittedSignedIn('dee');
    expect((await claimSlug({ slug: 'shared-name' }, owner)).status).toBe(200);

    const other = await joinAdmittedSignedIn('eli');
    const res = await claimSlug({ slug: 'shared-name' }, other);
    expect(res.status).toBe(409);
    expect(((await res.json()) as ClaimResponse).error).toBe('slug_taken');

    // Different casing / spacing collides too (uniqueness is on the normalised value).
    const res2 = await claimSlug({ slug: '  SHARED-NAME ' }, other);
    expect(res2.status).toBe(409);
    expect(((await res2.json()) as ClaimResponse).error).toBe('slug_taken');
  });

  it('refuses a second claim by the same member with 409 already_claimed', async () => {
    const cookie = await joinAdmittedSignedIn('fin');
    expect((await claimSlug({ slug: 'fin-first' }, cookie)).status).toBe(200);

    const res = await claimSlug({ slug: 'fin-second' }, cookie);
    expect(res.status).toBe(409);
    expect(((await res.json()) as ClaimResponse).error).toBe('already_claimed');

    // The original slug is unchanged.
    expect((await memberByUsername('fin'))?.slug).toBe('fin-first');
  });
});

describe('slug: Organiser Verification surface', () => {
  it('lists a pending claim, verifies it (stamps slug_verified_at), and drops it from pending', async () => {
    const cookie = await joinAdmittedSignedIn('gwen');
    await claimSlug({ slug: 'gwen-world' }, cookie);
    const gwenId = await h.userIdByUsername('gwen');

    // The claim appears in the pending queue.
    const pendingRes = await listPending(organiserCookie);
    expect(pendingRes.status).toBe(200);
    const pending = (await pendingRes.json()) as PendingResponse;
    expect(pending.pending.find((p) => p.userId === gwenId)?.slug).toBe('gwen-world');

    // Verify it.
    const verified = await verify(gwenId, organiserCookie);
    expect(verified.status).toBe(200);
    expect((await memberByUsername('gwen'))?.slug_verified_at).not.toBeNull();

    // Dropped from pending; the member's own state reads verified.
    const after = (await (await listPending(organiserCookie)).json()) as PendingResponse;
    expect(after.pending.find((p) => p.userId === gwenId)).toBeUndefined();
    const state = (await (await getMySlug(cookie)).json()) as PersonalSiteResponse;
    expect(state.personalSite.status).toBe('verified');
  });

  it('rejects a claim: clears slug + slug_claimed_at, returning the member to unclaimed', async () => {
    const cookie = await joinAdmittedSignedIn('huw');
    await claimSlug({ slug: 'huw-quest' }, cookie);
    const huwId = await h.userIdByUsername('huw');

    const res = await reject(huwId, organiserCookie);
    expect(res.status).toBe(200);

    const member = await memberByUsername('huw');
    expect(member?.slug).toBeNull();
    expect(member?.slug_claimed_at).toBeNull();

    // No longer pending, and the member may claim a fresh slug.
    const after = (await (await listPending(organiserCookie)).json()) as PendingResponse;
    expect(after.pending.find((p) => p.userId === huwId)).toBeUndefined();
    expect((await claimSlug({ slug: 'huw-again' }, cookie)).status).toBe(200);
  });

  it('refuses to verify a member who has not claimed a slug (409 no_slug)', async () => {
    const cookie = await joinAdmittedSignedIn('isla');
    void cookie; // isla never claims
    const islaId = await h.userIdByUsername('isla');
    const res = await verify(islaId, organiserCookie);
    expect(res.status).toBe(409);
    expect(((await res.json()) as ClaimResponse).error).toBe('no_slug');
  });

  it('refuses the Verification routes to a non-Organiser (and anonymous) with 403', async () => {
    const normoCookie = await joinAdmittedSignedIn('normo');
    const normoId = await h.userIdByUsername('normo');

    // Anonymous (no session).
    expect((await listPending()).status).toBe(403);

    // Signed in, but not an Organiser — every Verification route refuses.
    expect((await listPending(normoCookie)).status).toBe(403);
    expect((await verify(normoId, normoCookie)).status).toBe(403);
    expect((await reject(normoId, normoCookie)).status).toBe(403);

    // Sanity: the Organiser IS allowed through the same guard.
    expect((await listPending(organiserCookie)).status).toBe(200);
  });
});
