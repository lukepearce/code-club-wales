import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { GrillFetch, GrillResponseLike } from '../src/grill';
import { setupTestApp, type TestHarness, TURNSTILE_VALID_TOKEN } from './harness';

/**
 * grill — the "grill me" AI-coach proxy (POST /api/grill).
 *
 * Session gating IS the whole gate (a session only ever exists for an ADMITTED
 * member). These integration tests drive the real Hono app + Better Auth against
 * an ephemeral Postgres, with the upstream provider fetch STUBBED (no test ever
 * touches a real AI provider). They assert the contract: 401 signed out; turn
 * mode round-trips the model reply with max_tokens 700 and a seeded kickoff turn;
 * summary mode uses max_tokens 1800 and appends the write-up instruction; the
 * transcript is capped (MAX_MESSAGES 60 / MAX_CHARS 6000); an upstream error
 * surfaces as 502.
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
let nextResponse: () => GrillResponseLike;

function okReply(content: string): GrillResponseLike {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve({ choices: [{ message: { content } }] }),
    text: () => Promise.resolve(''),
  };
}

function errorReply(status: number, detail: string): GrillResponseLike {
  return {
    ok: false,
    status,
    json: () => Promise.resolve({}),
    text: () => Promise.resolve(detail),
  };
}

const capturingGrillFetch: GrillFetch = (url, init) => {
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
  h = await setupTestApp({ grillFetch: capturingGrillFetch });
});

afterAll(async () => {
  await h.teardown();
});

beforeEach(() => {
  captured = null;
  nextResponse = () => okReply('Default reply.');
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

function postGrill(body: Record<string, unknown>, cookie?: string): Promise<Response> {
  return h.request('/api/grill', {
    method: 'POST',
    headers: cookie
      ? { 'content-type': 'application/json', cookie }
      : { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

// --- tests ------------------------------------------------------------------

describe('grill: signed out', () => {
  it('refuses with 401 when there is no session', async () => {
    const res = await postGrill({ mode: 'grill', context: { name: 'Alex', qa: [] }, messages: [] });
    expect(res.status).toBe(401);
    expect(((await res.json()) as { error?: string }).error).toBe('unauthenticated');
    // The upstream was never called.
    expect(captured).toBeNull();
  });
});

describe('grill: turn mode', () => {
  it('round-trips the model reply and seeds a kickoff user turn (max_tokens 700)', async () => {
    const cookie = await joinAdmittedSignedIn('ada');
    nextResponse = () => okReply('Hi Ada! Your game sounds fun. What is the ONE main action?');

    const res = await postGrill(
      {
        mode: 'grill',
        context: { name: 'Ada', qa: [{ q: 'Big idea?', a: 'A racing game' }] },
        messages: [],
      },
      cookie,
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { text: string }).text).toBe(
      'Hi Ada! Your game sounds fun. What is the ONE main action?',
    );

    expect(captured).not.toBeNull();
    expect(captured!.url).toBe('https://grill.test/api/v1/chat/completions');
    expect(captured!.authorization).toBe('Bearer test-grill-key');
    expect(captured!.model).toBe('test-grill-model');
    expect(captured!.maxTokens).toBe(700);
    // System prompt first, then the seeded kickoff user turn (no messages sent).
    expect(captured!.messages[0]!.role).toBe('system');
    expect(captured!.messages[1]!.role).toBe('user');
    expect(captured!.messages[1]!.content).toContain('start grilling me');
    // The context (name + card answers) is woven into the system prompt.
    expect(captured!.messages[0]!.content).toContain('Ada');
    expect(captured!.messages[0]!.content).toContain('A racing game');
  });

  it('does not seed a kickoff when the transcript already starts with a user turn', async () => {
    const cookie = await joinAdmittedSignedIn('ben');
    const res = await postGrill(
      {
        mode: 'grill',
        context: { name: 'Ben', qa: [] },
        messages: [
          { role: 'user', content: 'My game is about cats.' },
          { role: 'assistant', content: 'Nice! What do the cats do?' },
          { role: 'user', content: 'They fly.' },
        ],
      },
      cookie,
    );
    expect(res.status).toBe(200);
    // system + the 3 real turns, no injected kickoff.
    expect(captured!.messages).toHaveLength(4);
    expect(captured!.messages[1]!.content).toBe('My game is about cats.');
  });
});

describe('grill: summary mode', () => {
  it('uses max_tokens 1800 and appends the final write-up instruction', async () => {
    const cookie = await joinAdmittedSignedIn('cara');
    const plan = JSON.stringify({
      gameName: 'Sky Cats',
      tagline: 'Fly, pounce, win.',
      bigIdea: 'Cats that fly.',
      coreLoop: 'Fly around collecting fish.',
      mainAction: 'Flap',
      howYouWin: 'Most fish wins.',
      v1: 'One cat, one level.',
      notInV1: ['multiplayer', 'shops'],
      nextStep: 'Draw the cat.',
      hypeLine: 'Go build it!',
    });
    nextResponse = () => okReply(plan);

    const res = await postGrill(
      {
        mode: 'summary',
        context: { name: 'Cara', qa: [] },
        messages: [
          { role: 'assistant', content: 'What is the core loop?' },
          { role: 'user', content: 'Collect fish while flying.' },
        ],
      },
      cookie,
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { text: string }).text).toBe(plan);

    expect(captured!.maxTokens).toBe(1800);
    expect(captured!.temperature).toBe(0.6);
    // The last message is the injected "write up my plan now" instruction.
    const last = captured!.messages[captured!.messages.length - 1]!;
    expect(last.role).toBe('user');
    expect(last.content).toContain('Write up my final game plan now');
  });
});

describe('grill: transcript caps', () => {
  it('caps to the last MAX_MESSAGES turns, each truncated to MAX_CHARS', async () => {
    const cookie = await joinAdmittedSignedIn('dex');
    const huge = 'x'.repeat(9000);
    // 80 user turns, each 9000 chars — both caps must bite.
    const messages = Array.from({ length: 80 }, (_, i) => ({
      role: 'user' as const,
      content: `${i}:${huge}`,
    }));

    const res = await postGrill(
      { mode: 'grill', context: { name: 'Dex', qa: [] }, messages },
      cookie,
    );
    expect(res.status).toBe(200);

    const sent = captured!.messages;
    // system + at most 60 convo turns (no kickoff: the slice still starts on a user turn).
    expect(sent).toHaveLength(61);
    expect(sent[0]!.role).toBe('system');
    const convo = sent.slice(1);
    expect(convo).toHaveLength(60);
    for (const m of convo) {
      expect(m.content.length).toBeLessThanOrEqual(6000);
    }
    // It kept the LAST 60 (message index 20 is the first survivor).
    expect(convo[0]!.content.startsWith('20:')).toBe(true);
    expect(convo[59]!.content.startsWith('79:')).toBe(true);
  });
});

describe('grill: upstream failure', () => {
  it('answers 502 with a friendly message when the provider errors', async () => {
    const cookie = await joinAdmittedSignedIn('eli');
    nextResponse = () => errorReply(429, 'rate limited');

    const res = await postGrill(
      { mode: 'grill', context: { name: 'Eli', qa: [] }, messages: [] },
      cookie,
    );
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error?: string }).error).toContain('hiccup');
  });

  it('answers 502 when the provider returns an empty completion', async () => {
    const cookie = await joinAdmittedSignedIn('fin');
    nextResponse = () => okReply('   ');

    const res = await postGrill(
      { mode: 'grill', context: { name: 'Fin', qa: [] }, messages: [] },
      cookie,
    );
    expect(res.status).toBe(502);
  });
});

describe('grill: not configured', () => {
  it('answers 503 when no provider key is set', async () => {
    const noKey = await setupTestApp({
      grillFetch: capturingGrillFetch,
      grillConfig: { apiKey: '' },
    });
    try {
      const joinRes = await noKey.request('/api/join', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          turnstileToken: TURNSTILE_VALID_TOKEN,
          username: 'gwen',
          password: PASSWORD,
        }),
      });
      expect(joinRes.status).toBe(201);
      await noKey.admitByUsername('gwen');
      const signed = await noKey.request('/api/auth/sign-in/username', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'gwen', password: PASSWORD }),
      });
      const cookie = signed.headers
        .getSetCookie()
        .map((c) => c.split(';')[0] ?? '')
        .filter(Boolean)
        .join('; ');

      const res = await noKey.request('/api/grill', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ mode: 'grill', context: { name: 'Gwen', qa: [] }, messages: [] }),
      });
      expect(res.status).toBe(503);
    } finally {
      await noKey.teardown();
    }
  });
});
