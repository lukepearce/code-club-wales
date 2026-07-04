import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestHarness, TURNSTILE_VALID_TOKEN } from './harness';

/**
 * Lesson-progress persistence slice.
 *
 * Session gating IS the whole gate (a session only ever exists for an ADMITTED
 * member), so every route is signed-in-only. These integration tests drive the
 * real Hono app + Better Auth against an ephemeral Postgres and assert the
 * contract: 401 signed out; PUT creates then fully replaces the payload;
 * started_at stamped once; last_active_at advances every write; completed_at is
 * monotonic; GET single + list scoped to the caller; migrate inserts once and
 * never overwrites an existing row on replay.
 */

const PASSWORD = 'correct-horse-battery';

// The two lessons that persist progress, as registered in the shared domain.
const QUESTION_CARDS = {
  lessonId: 'phase-0-question-cards',
  lessonType: 'question-cards',
} as const;
const GRILL_ME = { lessonId: 'phase-1-grill-me', lessonType: 'grill-me' } as const;

let h: TestHarness;

beforeAll(async () => {
  h = await setupTestApp();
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

function getList(cookie?: string): Promise<Response> {
  return h.request('/api/lesson-progress', { headers: cookie ? { cookie } : {} });
}

function getOne(lessonId: string, cookie?: string): Promise<Response> {
  return h.request(`/api/lesson-progress/${lessonId}`, { headers: cookie ? { cookie } : {} });
}

function putProgress(
  lessonId: string,
  body: Record<string, unknown>,
  cookie?: string,
): Promise<Response> {
  return h.request(`/api/lesson-progress/${lessonId}`, {
    method: 'PUT',
    headers: jsonHeaders(cookie),
    body: JSON.stringify(body),
  });
}

function migrate(body: Record<string, unknown>, cookie?: string): Promise<Response> {
  return h.request('/api/lesson-progress/migrate', {
    method: 'POST',
    headers: jsonHeaders(cookie),
    body: JSON.stringify(body),
  });
}

/** A short real delay so consecutive writes land on distinct wall-clock ms. */
function tick(ms = 15): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// --- response shapes --------------------------------------------------------

interface ProgressView {
  lessonId: string;
  lessonType: string;
  startedAt: string;
  lastActiveAt: string;
  completedAt: string | null;
  payload: Record<string, unknown>;
}
interface OneResponse {
  ok: boolean;
  progress: ProgressView | null;
}
interface ListResponse {
  ok: boolean;
  progress: ProgressView[];
}
interface MigrateResponse {
  ok: boolean;
  migrated: boolean;
}

async function one(res: Response): Promise<OneResponse> {
  return (await res.json()) as OneResponse;
}

// --- tests ------------------------------------------------------------------

describe('lesson-progress: signed out', () => {
  it('refuses every route with 401 when there is no session', async () => {
    expect((await getList()).status).toBe(401);
    expect((await getOne(QUESTION_CARDS.lessonId)).status).toBe(401);

    const put = await putProgress(QUESTION_CARDS.lessonId, {
      lessonType: QUESTION_CARDS.lessonType,
      payload: { a: 1 },
    });
    expect(put.status).toBe(401);
    expect(((await put.json()) as { error?: string }).error).toBe('unauthenticated');

    const mig = await migrate({
      lessonId: QUESTION_CARDS.lessonId,
      lessonType: QUESTION_CARDS.lessonType,
      payload: { a: 1 },
    });
    expect(mig.status).toBe(401);
  });
});

describe('lesson-progress: PUT create + full replace', () => {
  it('creates a row, then fully replaces the payload (old keys are gone)', async () => {
    const cookie = await joinAdmittedSignedIn('ada');

    const first = await putProgress(
      QUESTION_CARDS.lessonId,
      { lessonType: QUESTION_CARDS.lessonType, payload: { step: 1, answers: ['x'] } },
      cookie,
    );
    expect(first.status).toBe(200);
    const firstBody = await one(first);
    expect(firstBody.ok).toBe(true);
    expect(firstBody.progress).not.toBeNull();
    expect(firstBody.progress!.lessonType).toBe('question-cards');
    expect(firstBody.progress!.payload).toEqual({ step: 1, answers: ['x'] });
    expect(firstBody.progress!.completedAt).toBeNull();

    // GET single reflects the write.
    const got = await one(await getOne(QUESTION_CARDS.lessonId, cookie));
    expect(got.progress!.payload).toEqual({ step: 1, answers: ['x'] });

    // A second write with a disjoint payload fully replaces it.
    const second = await putProgress(
      QUESTION_CARDS.lessonId,
      { lessonType: QUESTION_CARDS.lessonType, payload: { done: true } },
      cookie,
    );
    expect(second.status).toBe(200);
    expect((await one(second)).progress!.payload).toEqual({ done: true });

    const gotAgain = await one(await getOne(QUESTION_CARDS.lessonId, cookie));
    expect(gotAgain.progress!.payload).toEqual({ done: true });
  });

  it('rejects an unknown lesson id / mismatched lesson type with 422', async () => {
    const cookie = await joinAdmittedSignedIn('ari');

    // Known id, wrong type.
    const mislabelled = await putProgress(
      QUESTION_CARDS.lessonId,
      { lessonType: GRILL_ME.lessonType, payload: { a: 1 } },
      cookie,
    );
    expect(mislabelled.status).toBe(422);
    expect(((await mislabelled.json()) as { error?: string }).error).toBe('invalid_lesson');

    // Unknown id.
    const unknown = await putProgress(
      'phase-9-nope',
      { lessonType: QUESTION_CARDS.lessonType, payload: { a: 1 } },
      cookie,
    );
    expect(unknown.status).toBe(422);

    // A non-object payload trips the envelope validator.
    const badPayload = await putProgress(
      QUESTION_CARDS.lessonId,
      { lessonType: QUESTION_CARDS.lessonType, payload: [1, 2, 3] },
      cookie,
    );
    expect(badPayload.status).toBe(422);
    expect(((await badPayload.json()) as { error?: string }).error).toBe('invalid_payload');
  });
});

describe('lesson-progress: lifecycle stamping', () => {
  it('stamps started_at once and advances last_active_at on every write', async () => {
    const cookie = await joinAdmittedSignedIn('bea');

    const r1 = await one(
      await putProgress(
        GRILL_ME.lessonId,
        { lessonType: GRILL_ME.lessonType, payload: { n: 1 } },
        cookie,
      ),
    );
    const started1 = r1.progress!.startedAt;
    const active1 = r1.progress!.lastActiveAt;

    await tick();

    const r2 = await one(
      await putProgress(
        GRILL_ME.lessonId,
        { lessonType: GRILL_ME.lessonType, payload: { n: 2 } },
        cookie,
      ),
    );
    // started_at is stamped once — preserved verbatim across writes.
    expect(r2.progress!.startedAt).toBe(started1);
    // last_active_at advances every write.
    expect(new Date(r2.progress!.lastActiveAt).getTime()).toBeGreaterThan(
      new Date(active1).getTime(),
    );
  });

  it('stamps completed_at when first completed, then never clears or moves it', async () => {
    const cookie = await joinAdmittedSignedIn('cai');

    const r1 = await one(
      await putProgress(
        QUESTION_CARDS.lessonId,
        { lessonType: QUESTION_CARDS.lessonType, payload: { p: 1 } },
        cookie,
      ),
    );
    expect(r1.progress!.completedAt).toBeNull();

    await tick();
    const r2 = await one(
      await putProgress(
        QUESTION_CARDS.lessonId,
        { lessonType: QUESTION_CARDS.lessonType, payload: { p: 2 }, completed: true },
        cookie,
      ),
    );
    const completedAt = r2.progress!.completedAt;
    expect(completedAt).not.toBeNull();

    // A later save that sends completed:false must NOT clear it.
    await tick();
    const r3 = await one(
      await putProgress(
        QUESTION_CARDS.lessonId,
        { lessonType: QUESTION_CARDS.lessonType, payload: { p: 3 }, completed: false },
        cookie,
      ),
    );
    expect(r3.progress!.completedAt).toBe(completedAt);

    // A later plain save must NOT move it.
    await tick();
    const r4 = await one(
      await putProgress(
        QUESTION_CARDS.lessonId,
        { lessonType: QUESTION_CARDS.lessonType, payload: { p: 4 } },
        cookie,
      ),
    );
    expect(r4.progress!.completedAt).toBe(completedAt);
  });
});

describe('lesson-progress: reads (single + list)', () => {
  it('GET single returns null when the member has no row for that lesson', async () => {
    const cookie = await joinAdmittedSignedIn('dee');
    const res = await getOne(QUESTION_CARDS.lessonId, cookie);
    expect(res.status).toBe(200);
    expect((await one(res)).progress).toBeNull();
  });

  it("GET list returns exactly the caller's rows, isolated from other members", async () => {
    const cookie = await joinAdmittedSignedIn('efa');
    await putProgress(
      QUESTION_CARDS.lessonId,
      { lessonType: QUESTION_CARDS.lessonType, payload: { a: 1 } },
      cookie,
    );
    await putProgress(
      GRILL_ME.lessonId,
      { lessonType: GRILL_ME.lessonType, payload: { b: 2 } },
      cookie,
    );

    // A different member writes their own row for the same lesson.
    const otherCookie = await joinAdmittedSignedIn('fai');
    await putProgress(
      QUESTION_CARDS.lessonId,
      { lessonType: QUESTION_CARDS.lessonType, payload: { z: 9 } },
      otherCookie,
    );

    const res = await getList(cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as ListResponse;
    expect(body.progress.map((p) => p.lessonId).sort()).toEqual([
      'phase-0-question-cards',
      'phase-1-grill-me',
    ]);
    // Isolation: efa sees efa's payload, not fai's.
    const qc = body.progress.find((p) => p.lessonId === 'phase-0-question-cards');
    expect(qc!.payload).toEqual({ a: 1 });
  });
});

describe('lesson-progress: migrate (idempotent, never overwrites)', () => {
  it('inserts once from a legacy snapshot, using the legacy startedAt', async () => {
    const cookie = await joinAdmittedSignedIn('gwil');
    const legacyStarted = '2026-01-15T08:30:00.000Z';

    const res = await migrate(
      {
        lessonId: QUESTION_CARDS.lessonId,
        lessonType: QUESTION_CARDS.lessonType,
        payload: { legacy: true },
        startedAt: legacyStarted,
      },
      cookie,
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as MigrateResponse).migrated).toBe(true);

    const got = await one(await getOne(QUESTION_CARDS.lessonId, cookie));
    expect(got.progress!.payload).toEqual({ legacy: true });
    expect(got.progress!.startedAt).toBe(legacyStarted);
    expect(got.progress!.completedAt).toBeNull();
  });

  it('replaying the same migrate is a no-op (migrated:false) and leaves the row unchanged', async () => {
    const cookie = await joinAdmittedSignedIn('hana');
    const first = await migrate(
      {
        lessonId: GRILL_ME.lessonId,
        lessonType: GRILL_ME.lessonType,
        payload: { v: 1 },
        startedAt: '2026-02-02T10:00:00.000Z',
      },
      cookie,
    );
    expect(((await first.json()) as MigrateResponse).migrated).toBe(true);

    // Replay with a DIFFERENT payload + earlier start: must not overwrite.
    const replay = await migrate(
      {
        lessonId: GRILL_ME.lessonId,
        lessonType: GRILL_ME.lessonType,
        payload: { v: 999 },
        startedAt: '2020-01-01T00:00:00.000Z',
      },
      cookie,
    );
    expect(replay.status).toBe(200);
    expect(((await replay.json()) as MigrateResponse).migrated).toBe(false);

    const got = await one(await getOne(GRILL_ME.lessonId, cookie));
    expect(got.progress!.payload).toEqual({ v: 1 });
    expect(got.progress!.startedAt).toBe('2026-02-02T10:00:00.000Z');
  });

  it('never overwrites progress created by a normal save', async () => {
    const cookie = await joinAdmittedSignedIn('ioan');
    await putProgress(
      QUESTION_CARDS.lessonId,
      { lessonType: QUESTION_CARDS.lessonType, payload: { real: 'progress' } },
      cookie,
    );

    const res = await migrate(
      {
        lessonId: QUESTION_CARDS.lessonId,
        lessonType: QUESTION_CARDS.lessonType,
        payload: { legacy: 'snapshot' },
      },
      cookie,
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as MigrateResponse).migrated).toBe(false);

    const got = await one(await getOne(QUESTION_CARDS.lessonId, cookie));
    expect(got.progress!.payload).toEqual({ real: 'progress' });
  });
});
