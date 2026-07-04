import { MAX_TEXT_FILE_BYTES } from '@codeclub/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { siteChatTranscript, siteChatTurn, type SiteChatTranscriptMessage } from '../src/db/schema';
import type { SiteChatFetch, SiteChatResponseLike } from '../src/site-chat';
import { TRANSCRIPT_MAX_MESSAGES } from '../src/site-chat';
import { setupTestApp, type TestHarness, TURNSTILE_VALID_TOKEN } from './harness';

/**
 * site-chat — the AI chat that edits the Draft + the prompt coach.
 *
 * Integration tests drive the real Hono app + Better Auth against an
 * ephemeral Postgres with the upstream provider fetch STUBBED (the grill.ts
 * seam — no test ever touches a real provider). The contract under test: an
 * actionable prompt applies policy-gated edits to the caller's own Draft; a
 * vague prompt (clarifying-question turn) changes nothing; policy-violating
 * edits are refused individually while valid siblings apply; malformed model
 * output degrades to a plain-text reply; the transcript persists per member,
 * capped, replace-on-write; fresh start clears the transcript and ONLY the
 * transcript; the burst/daily budgets 429 with friendly copy; no key → 503.
 *
 * The main app runs with EFFECTIVELY UNLIMITED budgets so the functional
 * tests never trip them; a second app with tiny limits exercises the budget
 * (env-tunability), and a third with no key exercises the 503.
 */

const PASSWORD = 'correct-horse-battery';

/** The last request the stubbed upstream received (captured for assertions). */
interface CapturedUpstream {
  url: string;
  authorization: string | undefined;
  model: unknown;
  maxTokens: unknown;
  temperature: unknown;
  messages: Array<{ role: string; content: string }>;
}

let captured: CapturedUpstream | null = null;
// The response the stub returns for the NEXT call. Each test sets this.
let nextResponse: () => SiteChatResponseLike;

function okCompletion(content: string): SiteChatResponseLike {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve({ choices: [{ message: { content } }] }),
    text: () => Promise.resolve(''),
  };
}

/** A well-formed contract turn as the model should emit it. */
function okTurn(turn: Record<string, unknown>): SiteChatResponseLike {
  return okCompletion(JSON.stringify(turn));
}

const capturingFetch: SiteChatFetch = (url, init) => {
  const parsed = JSON.parse(init.body) as {
    model: unknown;
    max_tokens: unknown;
    temperature: unknown;
    messages: Array<{ role: string; content: string }>;
  };
  captured = {
    url,
    authorization: init.headers.Authorization,
    model: parsed.model,
    maxTokens: parsed.max_tokens,
    temperature: parsed.temperature,
    messages: parsed.messages,
  };
  return Promise.resolve(nextResponse());
};

let h: TestHarness;

beforeAll(async () => {
  h = await setupTestApp({
    siteChatFetch: capturingFetch,
    // Budgets out of the way for the functional tests; the tiny-limits app
    // below exercises them for real.
    siteChatConfig: { burstLimit: 10_000, dailyLimit: 10_000 },
  });
});

afterAll(async () => {
  await h.teardown();
});

beforeEach(() => {
  captured = null;
  nextResponse = () => okTurn({ reply: 'Default reply.', edits: [] });
});

// --- request helpers ---------------------------------------------------------

function cookieFrom(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0] ?? '')
    .filter(Boolean)
    .join('; ');
}

async function joinAdmittedSignedIn(app: TestHarness, username: string): Promise<string> {
  const joined = await app.request('/api/join', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ turnstileToken: TURNSTILE_VALID_TOKEN, username, password: PASSWORD }),
  });
  expect(joined.status).toBe(201);
  await app.admitByUsername(username);
  const signed = await app.request('/api/auth/sign-in/username', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password: PASSWORD }),
  });
  expect(signed.status).toBe(200);
  const cookie = cookieFrom(signed);
  expect(cookie).not.toBe('');
  return cookie;
}

function postChat(app: TestHarness, message: string, cookie?: string): Promise<Response> {
  return app.request('/api/site/chat', {
    method: 'POST',
    headers: cookie
      ? { 'content-type': 'application/json', cookie }
      : { 'content-type': 'application/json' },
    body: JSON.stringify({ message }),
  });
}

function getChat(app: TestHarness, cookie?: string): Promise<Response> {
  return app.request('/api/site/chat', { headers: cookie ? { cookie } : {} });
}

function postFreshStart(app: TestHarness, cookie?: string): Promise<Response> {
  return app.request('/api/site/chat/fresh-start', {
    method: 'POST',
    headers: cookie ? { cookie } : {},
  });
}

interface DraftListBody {
  ok: boolean;
  files: Array<{ path: string; content?: string }>;
}

async function draftFiles(cookie: string): Promise<DraftListBody['files']> {
  const res = await h.request('/api/site/draft', { headers: { cookie } });
  expect(res.status).toBe(200);
  return ((await res.json()) as DraftListBody).files;
}

interface ChatOkBody {
  ok: true;
  reply: string;
  coach: { worked: string; evenBetterIf: string } | null;
  editedPaths: string[];
  refusedEdits: Array<{ path: string; reasons: string[] }>;
  turnsRemainingToday: number;
}

interface ChatErrorBody {
  ok: false;
  error: string;
  reason?: string;
  message?: string;
  turnsRemainingToday?: number;
}

interface ChatStateBody {
  ok: true;
  messages: SiteChatTranscriptMessage[];
  turnsRemainingToday: number;
}

// --- tests --------------------------------------------------------------------

describe('site chat: signed out', () => {
  it('refuses the turn, the transcript read, and fresh start with 401', async () => {
    expect((await postChat(h, 'hello')).status).toBe(401);
    expect((await getChat(h)).status).toBe(401);
    expect((await postFreshStart(h)).status).toBe(401);
    expect(captured).toBeNull();
  });
});

describe('site chat: an actionable prompt applies edits', () => {
  let adaCookie: string;
  // The upstream request of the actionable turn, kept across the beforeEach
  // reset so the provider-shape and system-prompt tests can dissect it.
  let actionableRequest: CapturedUpstream;

  beforeAll(async () => {
    adaCookie = await joinAdmittedSignedIn(h, 'ada');
  });

  it('round-trips reply + coach and writes the edits into the Draft', async () => {
    nextResponse = () =>
      okTurn({
        reply: 'Done! I made your dragon page with its own stylesheet.',
        coach: {
          worked: 'You said exactly what the page is about.',
          evenBetterIf: 'Tell me your favourite colour and I can theme the whole page.',
        },
        edits: [
          { path: 'index.html', content: '<!doctype html><h1>Dragons rule</h1>' },
          { path: 'style.css', content: 'h1 { color: seagreen; }' },
        ],
      });

    const res = await postChat(
      h,
      'Make me a homepage about dragons with a green heading',
      adaCookie,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as ChatOkBody;
    expect(body.reply).toBe('Done! I made your dragon page with its own stylesheet.');
    expect(body.coach).toEqual({
      worked: 'You said exactly what the page is about.',
      evenBetterIf: 'Tell me your favourite colour and I can theme the whole page.',
    });
    expect(body.editedPaths).toEqual(['index.html', 'style.css']);
    expect(body.refusedEdits).toEqual([]);
    expect(typeof body.turnsRemainingToday).toBe('number');

    // The edits actually landed in the Draft.
    const files = await draftFiles(adaCookie);
    expect(files.find((f) => f.path === 'index.html')?.content).toBe(
      '<!doctype html><h1>Dragons rule</h1>',
    );
    expect(files.find((f) => f.path === 'style.css')?.content).toBe('h1 { color: seagreen; }');

    actionableRequest = captured!;
  });

  it('sends the provider the configured model, token cap, and temperature 0.7', () => {
    expect(actionableRequest.url).toBe('https://site-chat.test/api/v1/chat/completions');
    expect(actionableRequest.authorization).toBe('Bearer test-site-chat-key');
    expect(actionableRequest.model).toBe('test-site-chat-model');
    expect(actionableRequest.maxTokens).toBe(8000);
    expect(actionableRequest.temperature).toBe(0.7);
  });

  it('encodes the curriculum in the system prompt (the acceptance criteria)', () => {
    const system = actionableRequest.messages[0]!;
    expect(system.role).toBe('system');
    const prompt = system.content;
    // The browser-native ladder: vanilla state + render fn → ES modules →
    // Preact via ESM import maps; never build tooling (ADR 0002).
    expect(prompt).toContain('state object and a render function');
    expect(prompt).toContain('ES modules');
    expect(prompt).toContain('Preact');
    expect(prompt).toContain('importmap');
    expect(prompt).toContain('any build tool');
    expect(prompt).toContain('no build step');
    // Separation of concerns is taught as pages grow.
    expect(prompt).toContain('extracting its CSS into style.css');
    // The flat-file contract.
    expect(prompt).toContain('index.html is the home page');
    expect(prompt).toContain('No folders, ever');
    expect(prompt).toContain('NEVER write or edit an image file');
    // The HARD actionable-or-ask rule.
    expect(prompt).toContain('HARD RULE');
    expect(prompt).toContain('ONE short clarifying question');
    // The grade-free coach.
    expect(prompt).toContain('grade-free');
    expect(prompt).toContain('NEVER give scores');
    // The fresh-start nudge and the JSON-only contract.
    expect(prompt).toContain('Fresh start');
    expect(prompt).toContain('ONLY a single JSON object');
  });

  it('re-sends the Draft text files fenced and path-labelled every turn', async () => {
    nextResponse = () => okTurn({ reply: 'Looking good!', edits: [] });
    const res = await postChat(h, 'What do you think of my site so far?', adaCookie);
    expect(res.status).toBe(200);

    const system = captured!.messages[0]!.content;
    expect(system).toContain('### index.html');
    expect(system).toContain('<!doctype html><h1>Dragons rule</h1>');
    expect(system).toContain('### style.css');
    expect(system).toContain('h1 { color: seagreen; }');
    // The transcript rides as plain role/content turns after the system message.
    const last = captured!.messages[captured!.messages.length - 1]!;
    expect(last).toEqual({ role: 'user', content: 'What do you think of my site so far?' });
    const priorUser = captured!.messages.find((m) => m.role === 'user');
    expect(priorUser!.content).toContain('dragons');
  });
});

describe('site chat: a vague prompt asks and edits nothing', () => {
  it('spends a turn on the clarifying question but leaves the Draft untouched', async () => {
    const cookie = await joinAdmittedSignedIn(h, 'ben');
    const before = await getChat(h, cookie);
    const turnsBefore = ((await before.json()) as ChatStateBody).turnsRemainingToday;

    nextResponse = () =>
      okTurn({
        reply: 'What should your site be about? Pick one thing you love!',
        coach: {
          worked: 'You jumped straight in.',
          evenBetterIf: 'Tell me the topic, like "make a site about my dog Rex".',
        },
        edits: [],
      });

    const res = await postChat(h, 'make it better', cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as ChatOkBody;
    expect(body.editedPaths).toEqual([]);
    expect(body.refusedEdits).toEqual([]);
    expect(body.reply).toContain('What should your site be about?');
    // The turn IS spent — asking is the model working for you.
    expect(body.turnsRemainingToday).toBe(turnsBefore - 1);

    expect(await draftFiles(cookie)).toEqual([]);
  });
});

describe('site chat: policy-violating edits are refused server-side', () => {
  it('refuses bad paths, image writes, and oversized files individually; valid siblings apply', async () => {
    const cookie = await joinAdmittedSignedIn(h, 'cara');
    // Multibyte content: within the parser's char cap but over the BYTE cap,
    // so the store's policy gate (not the contract parser) refuses it.
    const oversized = 'é'.repeat(150_000);
    nextResponse = () =>
      okTurn({
        reply: 'I tried a few things!',
        edits: [
          { path: 'css/style.css', content: 'p { margin: 0; }' },
          { path: 'cat.png', content: 'pretend-image-bytes' },
          { path: 'big.html', content: oversized },
          { path: 'about.html', content: '<h1>About Cara</h1>' },
        ],
      });

    const res = await postChat(h, 'Add an about page and tidy things up', cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as ChatOkBody;
    expect(body.editedPaths).toEqual(['about.html']);
    expect(body.refusedEdits).toEqual([
      // The path fails BOTH flatness and format — the policy reports every code.
      { path: 'css/style.css', reasons: ['has_directory', 'invalid_format'] },
      { path: 'cat.png', reasons: ['not_a_text_file'] },
      { path: 'big.html', reasons: ['file_too_large'] },
    ]);

    // Only the valid edit landed; the refused ones never touched the Draft.
    const files = await draftFiles(cookie);
    expect(files.map((f) => f.path)).toEqual(['about.html']);
    expect(Buffer.byteLength(oversized, 'utf8')).toBeGreaterThan(MAX_TEXT_FILE_BYTES);
  });
});

describe('site chat: malformed model output degrades gracefully', () => {
  it('returns the raw text as the reply with no edits and no coach', async () => {
    const cookie = await joinAdmittedSignedIn(h, 'dex');
    nextResponse = () => okCompletion('Hmm, let me think about that out loud instead of JSON...');

    const res = await postChat(h, 'Make a page about volcanoes', cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as ChatOkBody;
    expect(body.reply).toBe('Hmm, let me think about that out loud instead of JSON...');
    expect(body.coach).toBeNull();
    expect(body.editedPaths).toEqual([]);
    expect(await draftFiles(cookie)).toEqual([]);
  });
});

describe('site chat: the transcript persists, capped, replace-on-write', () => {
  it('persists user + assistant turns (coach included) and survives a reload', async () => {
    const cookie = await joinAdmittedSignedIn(h, 'eli');
    nextResponse = () =>
      okTurn({
        reply: 'Great start!',
        coach: { worked: 'Clear topic.', evenBetterIf: 'Name a colour too.' },
        edits: [],
      });
    expect((await postChat(h, 'A site about frogs', cookie)).status).toBe(200);

    const res = await getChat(h, cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as ChatStateBody;
    expect(body.messages).toEqual([
      { role: 'user', content: 'A site about frogs' },
      {
        role: 'assistant',
        content: 'Great start!',
        coach: { worked: 'Clear topic.', evenBetterIf: 'Name a colour too.' },
      },
    ]);
  });

  it('caps the stored transcript at TRANSCRIPT_MAX_MESSAGES, dropping the oldest', async () => {
    const cookie = await joinAdmittedSignedIn(h, 'fin');
    const finId = await h.crewMemberIdByUsername('fin');

    // Seed a full transcript directly — driving 40 turns over HTTP would be slow.
    const seeded: SiteChatTranscriptMessage[] = Array.from(
      { length: TRANSCRIPT_MAX_MESSAGES },
      (_, i) => ({
        role: i % 2 === 0 ? ('user' as const) : ('assistant' as const),
        content: `seeded message ${i}`,
      }),
    );
    await h.db.insert(siteChatTranscript).values({ crew_member_id: finId, messages: seeded });

    nextResponse = () => okTurn({ reply: 'Still with you!', edits: [] });
    expect((await postChat(h, 'one more turn', cookie)).status).toBe(200);

    const body = (await (await getChat(h, cookie)).json()) as ChatStateBody;
    expect(body.messages).toHaveLength(TRANSCRIPT_MAX_MESSAGES);
    // The two oldest seeded messages fell off; the new turn is at the end.
    expect(body.messages[0]!.content).toBe('seeded message 2');
    expect(body.messages[TRANSCRIPT_MAX_MESSAGES - 2]).toMatchObject({
      role: 'user',
      content: 'one more turn',
    });
    expect(body.messages[TRANSCRIPT_MAX_MESSAGES - 1]).toMatchObject({
      role: 'assistant',
      content: 'Still with you!',
    });
  });
});

describe('site chat: fresh start clears the transcript and ONLY the transcript', () => {
  it('keeps the Draft and the spent-turn budget intact', async () => {
    const cookie = await joinAdmittedSignedIn(h, 'gwen');
    nextResponse = () =>
      okTurn({
        reply: 'Made it!',
        edits: [{ path: 'index.html', content: '<h1>Gwen</h1>' }],
      });
    expect((await postChat(h, 'A homepage that says Gwen', cookie)).status).toBe(200);

    const before = (await (await getChat(h, cookie)).json()) as ChatStateBody;
    expect(before.messages).toHaveLength(2);

    const fresh = await postFreshStart(h, cookie);
    expect(fresh.status).toBe(200);
    expect(((await fresh.json()) as { ok: boolean }).ok).toBe(true);

    const after = (await (await getChat(h, cookie)).json()) as ChatStateBody;
    // The conversation is gone…
    expect(after.messages).toEqual([]);
    // …the budget is NOT refreshed (clearing context never mints turns)…
    expect(after.turnsRemainingToday).toBe(before.turnsRemainingToday);
    // …and the Draft is untouched (it lives outside the conversation).
    const files = await draftFiles(cookie);
    expect(files.find((f) => f.path === 'index.html')?.content).toBe('<h1>Gwen</h1>');
  });
});

describe('site chat: upstream failure burns no turn', () => {
  it('answers 502 and leaves budget + transcript + Draft untouched', async () => {
    const cookie = await joinAdmittedSignedIn(h, 'hana');
    const before = (await (await getChat(h, cookie)).json()) as ChatStateBody;

    nextResponse = () => ({
      ok: false,
      status: 429,
      json: () => Promise.resolve({}),
      text: () => Promise.resolve('rate limited'),
    });
    const res = await postChat(h, 'Make a page about space', cookie);
    expect(res.status).toBe(502);
    expect(((await res.json()) as ChatErrorBody).message).toContain('hiccup');

    const after = (await (await getChat(h, cookie)).json()) as ChatStateBody;
    expect(after.turnsRemainingToday).toBe(before.turnsRemainingToday);
    expect(after.messages).toEqual([]);
  });
});

describe('site chat: turn budgets are enforced and env-tunable', () => {
  let tiny: TestHarness;
  let idaCookie: string;

  beforeAll(async () => {
    tiny = await setupTestApp({
      siteChatConfig: { burstLimit: 2, burstWindowMinutes: 5, dailyLimit: 3 },
    });
    idaCookie = await joinAdmittedSignedIn(tiny, 'ida');
  });

  afterAll(async () => {
    await tiny.teardown();
  });

  it('429s the burst breaker with friendly copy naming the wait and suggesting paper', async () => {
    expect((await postChat(tiny, 'turn one', idaCookie)).status).toBe(200);
    expect((await postChat(tiny, 'turn two', idaCookie)).status).toBe(200);

    const res = await postChat(tiny, 'turn three', idaCookie);
    expect(res.status).toBe(429);
    const body = (await res.json()) as ChatErrorBody;
    expect(body.error).toBe('out_of_turns');
    expect(body.reason).toBe('burst');
    expect(body.message).toContain('5 minutes');
    expect(body.message).toContain('sketch');
    // One daily turn is still in the bank — only the burst window is spent.
    expect(body.turnsRemainingToday).toBe(1);
  });

  it('429s the daily budget with come-back-tomorrow copy', async () => {
    const cookie = await joinAdmittedSignedIn(tiny, 'jack');
    const jackId = await tiny.crewMemberIdByUsername('jack');
    // Three spent turns spread across the day, all OUTSIDE the burst window,
    // so the refusal can only be the daily budget.
    const now = Date.now();
    await tiny.db.insert(siteChatTurn).values(
      [2, 3, 4].map((hours) => ({
        crew_member_id: jackId,
        at: new Date(now - hours * 60 * 60 * 1000),
      })),
    );

    const res = await postChat(tiny, 'one more?', cookie);
    expect(res.status).toBe(429);
    const body = (await res.json()) as ChatErrorBody;
    expect(body.reason).toBe('daily');
    expect(body.message).toContain('tomorrow');
    expect(body.message).toContain('sketch');
    expect(body.turnsRemainingToday).toBe(0);

    // The GET view agrees: no turns left today.
    const state = (await (await getChat(tiny, cookie)).json()) as ChatStateBody;
    expect(state.turnsRemainingToday).toBe(0);
  });
});

describe('site chat: not configured', () => {
  it('answers 503 when no provider key is set', async () => {
    const noKey = await setupTestApp({ siteChatConfig: { apiKey: '' } });
    try {
      const cookie = await joinAdmittedSignedIn(noKey, 'kris');
      const res = await postChat(noKey, 'hello?', cookie);
      expect(res.status).toBe(503);
      expect(((await res.json()) as ChatErrorBody).error).toBe('not_configured');
    } finally {
      await noKey.teardown();
    }
  });
});
