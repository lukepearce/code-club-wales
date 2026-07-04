import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { createTurnstileVerifier, type TurnstileFetch } from '@codeclub/shared';
import { eq } from 'drizzle-orm';
import { setEmail, type SetEmailInput, type SetEmailResult } from '../src/account';
import { createApp, type App } from '../src/app';
import { createAuth, type Auth } from '../src/auth';
import { createDb, type Database, type DbOrTx } from '../src/db/client';
import { crewMember, user as userTable } from '../src/db/schema';
import { applyMigrations } from '../src/db/migrate';
import {
  completeGoogleJoin,
  type CompleteGoogleJoinInput,
  type CompleteGoogleJoinResult,
} from '../src/google';
import type { GrillConfig, GrillFetch } from '../src/grill';
import { joinCrew, type JoinInput, type JoinResult } from '../src/join';
import { resetPassword, type ResetInput, type ResetResult } from '../src/reset';
import type { SiteChatConfig, SiteChatFetch } from '../src/site-chat';

// Pinned to Railway's Postgres add-on major.
const POSTGRES_IMAGE = 'postgres:16';

const TEST_TRUSTED_ORIGINS = ['http://localhost:5173'];

/**
 * The preview-token signing secret the harness wires into the app. Exposed
 * (also as TestHarness.previewTokenSecret) so a test can mint an EXPIRED or
 * foreign-scoped token directly and prove the serving routes refuse it.
 */
export const TEST_PREVIEW_TOKEN_SECRET = 'test-preview-token-secret';

/**
 * The one token the default stubbed Turnstile fetch treats as valid. Tests that
 * exercise the happy path send this; any other (or absent) token is rejected,
 * so an integration test gets deterministic accept/reject without touching the
 * real Cloudflare endpoint. Import it from join tests.
 */
export const TURNSTILE_VALID_TOKEN = 'test-turnstile-ok-token';

/**
 * Default stub for the verifier's injected fetch: report `success:true` only
 * when the form body carries exactly `response=<TURNSTILE_VALID_TOKEN>`, else
 * `success:false`. Exact pair match (not substring) so look-alike tokens fail.
 * A test can pass its own `turnstileFetch` (e.g. one that rejects) to exercise
 * the failure / network-error seams.
 */
const defaultTurnstileFetch: TurnstileFetch = (_url, init) => {
  const pairs = (init?.body ?? '').split('&');
  const ok = pairs.includes(`response=${TURNSTILE_VALID_TOKEN}`);
  return Promise.resolve({
    json: () =>
      Promise.resolve(
        ok ? { success: true } : { success: false, 'error-codes': ['invalid-input-response'] },
      ),
  });
};

/** Default grill provider config for tests (a key so the coach isn't 503). */
const DEFAULT_GRILL_CONFIG: GrillConfig = {
  apiKey: 'test-grill-key',
  baseUrl: 'https://grill.test/api/v1',
  model: 'test-grill-model',
};

/**
 * Default stub for the grill proxy's injected upstream fetch: a canned OpenAI-
 * compatible reply, so a test that doesn't care about the AI can still hit the
 * endpoint. Grill tests pass their own `grillFetch` to capture the request and
 * script the response (turn / summary / upstream-error / cap enforcement).
 */
const defaultGrillFetch: GrillFetch = () =>
  Promise.resolve({
    ok: true,
    status: 200,
    json: () => Promise.resolve({ choices: [{ message: { content: 'Canned coach reply.' } }] }),
    text: () => Promise.resolve(''),
  });

/**
 * Default site-chat provider config for tests (a key so the coach isn't 503;
 * limits mirror the env defaults). Site-chat tests override the limits with
 * tiny values to exercise the burst/daily budgets without 60 requests.
 */
const DEFAULT_SITE_CHAT_CONFIG: SiteChatConfig = {
  apiKey: 'test-site-chat-key',
  baseUrl: 'https://site-chat.test/api/v1',
  model: 'test-site-chat-model',
  maxOutputTokens: 8000,
  burstLimit: 10,
  burstWindowMinutes: 5,
  dailyLimit: 60,
};

/**
 * Default stub for the site-chat engine's injected upstream fetch: a canned,
 * well-formed contract turn (no edits), so a test that doesn't care about the
 * AI can still hit the endpoint. Site-chat tests pass their own
 * `siteChatFetch` to capture the request and script the response.
 */
const defaultSiteChatFetch: SiteChatFetch = () =>
  Promise.resolve({
    ok: true,
    status: 200,
    json: () =>
      Promise.resolve({
        choices: [{ message: { content: '{"reply":"Canned site-chat reply.","edits":[]}' } }],
      }),
    text: () => Promise.resolve(''),
  });

export interface TestHarness {
  /** Drizzle db bound to the ephemeral container (full schema). */
  db: Database;
  /** Better Auth instance bound to that db. */
  auth: Auth;
  /** The mounted Hono app. */
  app: App;
  /** Fire a request straight at the Hono app (no socket). */
  request: (input: string, init?: RequestInit) => Promise<Response>;
  /** Call the join coordinator directly (bypasses HTTP) for unit-ish setup. */
  join: (input: JoinInput) => Promise<JoinResult>;
  /** Call the reset coordinator directly (bypasses HTTP) for unit-ish setup. */
  reset: (input: ResetInput) => Promise<ResetResult>;
  /** Call the Google completion coordinator directly (bypasses HTTP). */
  completeGoogleJoin: (input: CompleteGoogleJoinInput) => Promise<CompleteGoogleJoinResult>;
  /** Call the "set my email" coordinator directly (bypasses HTTP). */
  setEmail: (input: SetEmailInput) => Promise<SetEmailResult>;
  /** Grant Admission to a member by username (direct DB flip, for test setup). */
  admitByUsername: (username: string) => Promise<void>;
  /**
   * Stamp (or clear) a member's reset window directly, for test setup. Pass a
   * past Date to simulate an EXPIRED window, or null to close it. The Organiser
   * route is the real opener; this lets a test drive the clock by hand.
   */
  setResetWindowByUsername: (username: string, until: Date | null) => Promise<void>;
  /** Read a member's current reset_allowed_until (null when closed). */
  resetWindowByUsername: (username: string) => Promise<Date | null>;
  /** Resolve a Better Auth user id from a username (for route params in tests). */
  userIdByUsername: (username: string) => Promise<string>;
  /**
   * Resolve a crew_member.id (the domain uuid, NOT the Better Auth user id)
   * from a username — for seeding rows that FK crew_member directly (site
   * Drafts/Revisions, lesson progress) without walking the join by hand.
   */
  crewMemberIdByUsername: (username: string) => Promise<string>;
  /** The preview-token signing secret (mint expired/foreign tokens by hand). */
  previewTokenSecret: string;
  /** Raw connection string, e.g. for opening a second client in a test. */
  connectionString: string;
  /** The started Testcontainers Postgres container. */
  container: StartedPostgreSqlContainer;
  /** Close the pool and stop the container. Call in afterAll. */
  teardown: () => Promise<void>;
}

/** Per-file overrides for the harness. */
export interface TestHarnessOptions {
  /**
   * Usernames bootstrapped as Organisers (the `ORGANISER_USERNAMES` list). A
   * join with a matching username is auto-flagged + auto-admitted. Defaults to
   * empty, so by default no join becomes an Organiser.
   */
  organiserUsernames?: readonly string[];
  /**
   * Stub for the Turnstile verifier's injected fetch. Defaults to one that
   * accepts only `TURNSTILE_VALID_TOKEN`. Override to exercise the failure or
   * network-error seams (e.g. a fetch that rejects → join fails closed).
   */
  turnstileFetch?: TurnstileFetch;
  /**
   * Stub for the grill proxy's injected upstream fetch. Defaults to a canned
   * reply. Grill tests override this to capture the outgoing request and script
   * the response (turn round-trip, summary, upstream error, cap enforcement).
   */
  grillFetch?: GrillFetch;
  /** Override the grill provider config (e.g. an empty apiKey to force 503). */
  grillConfig?: Partial<GrillConfig>;
  /**
   * Stub for the site-chat engine's injected upstream fetch. Defaults to a
   * canned no-edit turn. Site-chat tests override this to capture the outgoing
   * request (system prompt, Draft context, caps) and script the structured
   * response (edits, clarifying question, malformed output, upstream error).
   */
  siteChatFetch?: SiteChatFetch;
  /**
   * Override the site-chat config: an empty apiKey to force 503, or tiny
   * burst/daily limits to exercise the turn budget.
   */
  siteChatConfig?: Partial<SiteChatConfig>;
}

/**
 * Boot an ephemeral Postgres (postgres:16) via Testcontainers, apply the
 * Drizzle migrations, and return a db + a Better Auth instance bound to it + a
 * Hono request helper. Reuse this from every integration test file:
 *
 *   const h = await setupTestApp();
 *   afterAll(() => h.teardown());
 *
 * Boots a fresh container per call, so each test file is fully isolated. Pass
 * `organiserUsernames` to exercise the Organiser bootstrap.
 */
export async function setupTestApp(options: TestHarnessOptions = {}): Promise<TestHarness> {
  const organiserUsernames = options.organiserUsernames ?? [];

  const container = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
  const connectionString = container.getConnectionUri();

  const { db, pool } = createDb(connectionString);
  await applyMigrations(db);

  const makeAuth = (database: DbOrTx): Auth =>
    createAuth({
      db: database,
      secret: 'test-secret-not-for-production',
      baseURL: 'http://localhost:3000',
      trustedOrigins: TEST_TRUSTED_ORIGINS,
      google: { clientId: '', clientSecret: '' },
    });

  const auth = makeAuth(db);

  // Real verifier, stubbed network seam — so integration tests cover the actual
  // createTurnstileVerifier wiring, not a hand-rolled fake.
  const turnstile = createTurnstileVerifier({
    secret: 'test-turnstile-secret',
    fetch: options.turnstileFetch ?? defaultTurnstileFetch,
  });

  const join = (input: JoinInput): Promise<JoinResult> =>
    joinCrew({ db, makeAuth, organiserUsernames, turnstile }, input);

  const reset = (input: ResetInput): Promise<ResetResult> => resetPassword({ db, makeAuth }, input);

  const completeGoogle = (input: CompleteGoogleJoinInput): Promise<CompleteGoogleJoinResult> =>
    completeGoogleJoin({ db, organiserUsernames }, input);

  const setEmailFn = (input: SetEmailInput): Promise<SetEmailResult> =>
    setEmail({ db, auth }, input);

  const app = createApp({
    auth,
    db,
    trustedOrigins: TEST_TRUSTED_ORIGINS,
    previewTokenSecret: TEST_PREVIEW_TOKEN_SECRET,
    joinCrew: join,
    resetPassword: reset,
    completeGoogleJoin: completeGoogle,
    setEmail: setEmailFn,
    grill: {
      config: { ...DEFAULT_GRILL_CONFIG, ...options.grillConfig },
      fetch: options.grillFetch ?? defaultGrillFetch,
    },
    siteChat: {
      config: { ...DEFAULT_SITE_CHAT_CONFIG, ...options.siteChatConfig },
      fetch: options.siteChatFetch ?? defaultSiteChatFetch,
    },
  });

  const request = (input: string, init?: RequestInit): Promise<Response> =>
    Promise.resolve(app.request(input, init));

  const admitByUsername = async (username: string): Promise<void> => {
    const rows = await db
      .select({ id: userTable.id })
      .from(userTable)
      .where(eq(userTable.username, username))
      .limit(1);
    const found = rows[0];
    if (!found) {
      throw new Error(`admitByUsername: no user with username "${username}"`);
    }
    await db
      .update(crewMember)
      .set({ admitted_at: new Date() })
      .where(eq(crewMember.user_id, found.id));
  };

  const userIdByUsername = async (username: string): Promise<string> => {
    const rows = await db
      .select({ id: userTable.id })
      .from(userTable)
      .where(eq(userTable.username, username))
      .limit(1);
    const found = rows[0];
    if (!found) {
      throw new Error(`userIdByUsername: no user with username "${username}"`);
    }
    return found.id;
  };

  const crewMemberIdByUsername = async (username: string): Promise<string> => {
    const userId = await userIdByUsername(username);
    const rows = await db
      .select({ id: crewMember.id })
      .from(crewMember)
      .where(eq(crewMember.user_id, userId))
      .limit(1);
    const found = rows[0];
    if (!found) {
      throw new Error(`crewMemberIdByUsername: no crew member for username "${username}"`);
    }
    return found.id;
  };

  const setResetWindowByUsername = async (username: string, until: Date | null): Promise<void> => {
    const userId = await userIdByUsername(username);
    await db
      .update(crewMember)
      .set({ reset_allowed_until: until })
      .where(eq(crewMember.user_id, userId));
  };

  const resetWindowByUsername = async (username: string): Promise<Date | null> => {
    const userId = await userIdByUsername(username);
    const rows = await db
      .select({ reset_allowed_until: crewMember.reset_allowed_until })
      .from(crewMember)
      .where(eq(crewMember.user_id, userId))
      .limit(1);
    return rows[0]?.reset_allowed_until ?? null;
  };

  const teardown = async (): Promise<void> => {
    await pool.end();
    await container.stop();
  };

  return {
    db,
    auth,
    app,
    request,
    join,
    reset,
    completeGoogleJoin: completeGoogle,
    setEmail: setEmailFn,
    admitByUsername,
    setResetWindowByUsername,
    resetWindowByUsername,
    userIdByUsername,
    crewMemberIdByUsername,
    previewTokenSecret: TEST_PREVIEW_TOKEN_SECRET,
    connectionString,
    container,
    teardown,
  };
}
