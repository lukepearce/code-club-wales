import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isUniqueViolation } from '../src/db/client';
import { crewMember, user as userTable } from '../src/db/schema';
import { setupTestApp, type TestHarness, TURNSTILE_VALID_TOKEN } from './harness';

/**
 * Personal-site slug claim.
 *
 * Claiming a slug is INSTANT and UNREVIEWED: the shared slug-policy's format
 * rules + reserved denylist are the only checks, and a claim enqueues NOTHING
 * — the Verification queue (/api/site/verifications) is fed by pending
 * Revisions at first Publish, never by claims. These integration tests drive
 * the real Hono app + Better Auth against an ephemeral Postgres and assert
 * the contract: signed-out 401; claim happy path (stamps slug +
 * slug_claimed_at, state building, queue untouched); invalid format; reserved
 * (incl. 'my' and 'alex-c'); duplicate slug; a second claim by the same
 * member refused; and the claim-era verification routes GONE from /api/slug.
 */

const ORGANISER_USERNAMES = ['orla'];
const PASSWORD = 'correct-horse-battery';

let h: TestHarness;
// The auto-admitted Organiser's session cookie, captured in beforeAll and used
// to read the (new) Verification queue when asserting a claim enqueues nothing.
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

function claimSlug(body: Record<string, unknown>, cookie?: string): Promise<Response> {
  return h.request('/api/slug/claim', {
    method: 'POST',
    headers: jsonHeaders(cookie),
    body: JSON.stringify(body),
  });
}

function getMySite(cookie: string): Promise<Response> {
  return h.request('/api/site', { headers: { cookie } });
}

function listPendingVerifications(cookie: string): Promise<Response> {
  return h.request('/api/site/verifications/pending', { headers: { cookie } });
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

interface ClaimResponse {
  ok: boolean;
  slug?: string;
  slugClaimedAt?: string;
  error?: string;
  reasons?: string[];
  message?: string;
}
interface SiteResponse {
  ok: boolean;
  site: { status: string; slug: string | null };
}
interface PendingResponse {
  ok: boolean;
  pending: Array<{ userId: string; slug: string }>;
}

// --- tests ------------------------------------------------------------------

describe('slug: signed out', () => {
  it('refuses the claim with 401 when there is no session', async () => {
    const claim = await claimSlug({ slug: 'cool-site' });
    expect(claim.status).toBe(401);
    expect(((await claim.json()) as ClaimResponse).error).toBe('unauthenticated');
  });
});

describe('slug: claim', () => {
  it('claims a slug instantly: stamps slug + slug_claimed_at, state building, queue untouched', async () => {
    const cookie = await joinAdmittedSignedIn('ada');

    // Before: unclaimed.
    const before = (await (await getMySite(cookie)).json()) as SiteResponse;
    expect(before.site.status).toBe('unclaimed');

    const res = await claimSlug({ slug: 'ada-games' }, cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as ClaimResponse;
    expect(body.ok).toBe(true);
    expect(body.slug).toBe('ada-games');
    expect(body.slugClaimedAt).toBeTruthy();

    // DB: slug + slug_claimed_at stamped; never verified at claim time.
    const member = await memberByUsername('ada');
    expect(member?.slug).toBe('ada-games');
    expect(member?.slug_claimed_at).not.toBeNull();
    expect(member?.slug_verified_at).toBeNull();
    expect(member?.pending_revision_id).toBeNull();

    // The member is BUILDING — claiming is instant and unreviewed.
    const after = (await (await getMySite(cookie)).json()) as SiteResponse;
    expect(after.site.status).toBe('building');
    expect(after.site.slug).toBe('ada-games');

    // And the Verification queue is untouched: nothing is pending until a
    // first Publish arrives (the claim-time queue was the old model).
    const adaId = await h.userIdByUsername('ada');
    const pendingRes = await listPendingVerifications(organiserCookie);
    expect(pendingRes.status).toBe(200);
    const pending = (await pendingRes.json()) as PendingResponse;
    expect(pending.pending.find((p) => p.userId === adaId)).toBeUndefined();
  });

  it('normalises the claim (trims + lowercases) before persisting', async () => {
    const cookie = await joinAdmittedSignedIn('ben');
    const res = await claimSlug({ slug: '  Ben-Builds  ' }, cookie);
    expect(res.status).toBe(200);
    expect(((await res.json()) as ClaimResponse).slug).toBe('ben-builds');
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

  it('backs the check-then-set with a DB UNIQUE constraint (the race arbiter)', async () => {
    // Two simultaneous claims can both pass the friendly pre-check; the slug
    // column's UNIQUE constraint is what makes the loser fail instead of
    // double-claiming. Prove the constraint bites on a direct write that
    // bypasses the route's pre-check entirely.
    const cookie = await joinAdmittedSignedIn('gail');
    expect((await claimSlug({ slug: 'gail-games' }, cookie)).status).toBe(200);

    await joinAdmittedSignedIn('hana');
    const hana = await memberByUsername('hana');
    const raced = await h.db
      .update(crewMember)
      .set({ slug: 'gail-games' })
      .where(eq(crewMember.id, hana!.id))
      .then(
        () => null,
        (error: unknown) => error,
      );
    // The write was refused, and the routes' race handler recognises it (the
    // wrapped pg error carries SQLSTATE 23505 in its cause chain).
    expect(raced).not.toBeNull();
    expect(isUniqueViolation(raced)).toBe(true);
  });
});

describe('slug: the claim-era verification surface is gone', () => {
  it('no longer serves the old own-state read or the old Verification routes', async () => {
    // The member's own state moved to GET /api/site; the Verification queue
    // moved to /api/site/verifications, fed by pending Revisions only.
    expect((await h.request('/api/slug', { headers: { cookie: organiserCookie } })).status).toBe(
      404,
    );
    expect(
      (
        await h.request('/api/slug/verifications/pending', {
          headers: { cookie: organiserCookie },
        })
      ).status,
    ).toBe(404);
    const orlaId = await h.userIdByUsername('orla');
    expect(
      (
        await h.request(`/api/slug/verifications/${orlaId}/verify`, {
          method: 'POST',
          headers: { cookie: organiserCookie },
        })
      ).status,
    ).toBe(404);
  });
});
