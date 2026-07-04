import { Hono } from 'hono';
import type { Auth } from './auth';

/**
 * grill — the "grill me" AI coach proxy (Phase 1 lesson).
 *
 * A faithful port of the old zero-dependency Vercel function
 * (apps/web/api/grill.js): a single stateless proxy to an OpenAI-compatible
 * chat-completions API, so the provider key NEVER reaches the browser. It speaks
 * the OpenAI shape, so it works unchanged against OpenRouter / Groq / OpenAI /
 * direct providers — moving to paid Claude is just a GRILL_MODEL change.
 *
 *   POST /api/grill
 *     body { mode?: "grill" | "summary",
 *            context?: { name?: string, qa?: [{ q, a }] },
 *            messages?: [{ role: "user"|"assistant", content }] }
 *     -> { text }  (or { error } with a non-200 status)
 *
 * Session gating IS the whole gate (a session only ever exists for an ADMITTED
 * Crew member), so requiring a valid session is sufficient — this endpoint holds
 * no per-member state, so unlike lesson-progress it does not resolve a
 * crew_member id; the session's mere existence is the authorisation.
 *
 * The upstream fetch is INJECTED (the turnstile.ts seam pattern): production
 * passes the platform `fetch`; integration tests pass a stub, so no test ever
 * touches a real provider. Transcript is capped server-side (MAX_MESSAGES /
 * MAX_CHARS) and turn vs summary mode pick different token budgets and prompts.
 */

/** Keep the transcript bounded before it reaches the model. */
export const MAX_MESSAGES = 60;
/** Cap each message's content (in characters) before it reaches the model. */
export const MAX_CHARS = 6000;

/** The provider defaults, matching the old function exactly (free-by-default). */
export const DEFAULT_GRILL_BASE_URL = 'https://openrouter.ai/api/v1';
export const DEFAULT_GRILL_MODEL = 'meta-llama/llama-3.3-70b-instruct:free';

/** The init the proxy hands its injected fetch. */
export interface GrillFetchInit {
  method: string;
  headers: Record<string, string>;
  body: string;
}

/**
 * Minimal structural shape of the bit of a fetch `Response` the proxy depends
 * on. The real global fetch's `Response` satisfies this, so production injects
 * `fetch` directly; tests inject a stub.
 */
export interface GrillResponseLike {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
}

/** The injected upstream fetch — the module's only network IO. */
export type GrillFetch = (url: string, init: GrillFetchInit) => Promise<GrillResponseLike>;

/** Provider configuration (from env.ts): key + base URL + model id. */
export interface GrillConfig {
  /** Provider API key (OpenRouter: sk-or-...). Empty disables the coach (503). */
  apiKey: string;
  /** OpenAI-compatible base URL. Default OpenRouter. Trailing slashes are trimmed. */
  baseUrl: string;
  /** The chat model id. Default the free Llama id (a fresh clone never spends). */
  model: string;
}

export interface GrillDeps {
  /** Better Auth instance, used to resolve the caller's session from headers. */
  auth: Auth;
  /** Provider config. */
  config: GrillConfig;
  /** Injected upstream fetch (the turnstile.ts seam) — the module's only IO. */
  fetch: GrillFetch;
}

type Mode = 'grill' | 'summary';

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface QaPair {
  q: string;
  a: string;
}

/**
 * Build the context block from the Phase 0 card answers. Reads `name` and `qa`
 * defensively (the body is untrusted), then quotes the answers back so the coach
 * can build questions from the young designer's own words. Ported verbatim.
 */
function buildContextBlock(context: unknown): string {
  const ctx = (context ?? {}) as { name?: unknown; qa?: unknown };
  const name = String(ctx.name ?? '')
    .slice(0, 80)
    .trim();
  const qaRaw = Array.isArray(ctx.qa) ? ctx.qa : [];
  const lines: string[] = [];
  if (name) lines.push(`The young game designer's name is ${name}.`);
  const answered: QaPair[] = qaRaw
    .filter((p): p is { q?: unknown; a?: unknown } => typeof p === 'object' && p !== null)
    .filter((p) => String(p.a ?? '').trim())
    .map((p) => ({
      q: String(p.q ?? '')
        .slice(0, 300)
        .trim(),
      a: String(p.a ?? '')
        .slice(0, 1000)
        .trim(),
    }));
  if (answered.length) {
    lines.push(
      'Here is what they wrote during the question-card session. This is your raw material — refer to it, quote it back, and build your questions from it:',
    );
    for (const { q, a } of answered) {
      lines.push(`• Q: ${q}\n  A: ${a}`);
    }
  } else {
    lines.push(
      "They haven't shared specific card answers yet, so begin by asking them to describe their game idea in their own words, then grill from there.",
    );
  }
  return lines.join('\n');
}

const grillSystem = (ctx: string): string =>
  `You are a friendly but sharp game-design coach for a young person (roughly 8 to 14 years old) at a small code club in Wales. They have brainstormed a game idea using a deck of question cards. Speak in short, warm, jargon-free sentences and use their game's own words.

${ctx}

Interview me relentlessly about every aspect of this plan until we reach a shared understanding. Walk down each branch of the design tree, resolving dependencies between decisions one-by-one. For each question, provide your recommended answer.

Ask the questions one at a time, waiting for feedback on each question before continuing. Asking multiple questions at once is bewildering.

Start now: greet them by name, reflect the gist of their game back in one sentence so they know you've read their cards, then ask your first question. Keep every message short.`;

const summarySystem = (ctx: string): string =>
  `You are turning a young game designer's "grill me" session into a structured game plan. The designer is roughly 8 to 14 years old, at a code club. Base every field ONLY on what they actually said (their card answers + the conversation) — do not invent features they never mentioned. Keep the language simple, concrete, and exciting for a kid.

${ctx}

Respond with ONLY a single JSON object — no prose, no Markdown, no code fences. Use exactly these keys:
{
  "gameName": "a short, punchy name for the game (invent one from their idea if they didn't give one)",
  "tagline": "one short, exciting sentence that sells the game",
  "bigIdea": "1-2 sentences: what the game is",
  "coreLoop": "the main thing the player does over and over",
  "mainAction": "the single most important button or move",
  "howYouWin": "how you win, or that it's endless and what keeps you playing",
  "v1": "the smallest playable version to build first - be concrete",
  "notInV1": ["3 to 5 cool things to leave out of the first build"],
  "nextStep": "one specific thing to do next to start building",
  "hypeLine": "one short, high-energy cheer to get them excited to build it"
}

All values are plain strings except notInV1, which is an array of short strings. Output the JSON object and nothing else.`;

/**
 * Keep only well-formed user/assistant turns, cap the transcript to the last
 * MAX_MESSAGES, and cap each message's content to MAX_CHARS. Ported verbatim.
 */
function sanitizeMessages(raw: unknown): ChatMessage[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (m): m is ChatMessage =>
        typeof m === 'object' &&
        m !== null &&
        ((m as ChatMessage).role === 'user' || (m as ChatMessage).role === 'assistant') &&
        typeof (m as ChatMessage).content === 'string',
    )
    .slice(-MAX_MESSAGES)
    .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_CHARS) }));
}

/**
 * Build the grill proxy sub-app. Mounted by the main app at /api/grill, so the
 * parent's CORS middleware (/api/*) already applies.
 */
export function createGrillApp(deps: GrillDeps): Hono {
  const app = new Hono();

  // Session gate. A session only ever exists for an ADMITTED Crew member, so its
  // mere presence is the whole authorisation — 401 for anyone without one.
  app.use('*', async (c, next) => {
    const authed = await deps.auth.api.getSession({ headers: c.req.raw.headers });
    if (!authed?.user) {
      return c.json(
        { ok: false, error: 'unauthenticated', message: 'Sign in to use the coach.' },
        401,
      );
    }
    await next();
  });

  app.post('/', async (c) => {
    // Provider not configured: the coach is off (matches the old 503).
    if (!deps.config.apiKey) {
      return c.json(
        { error: 'The grilling coach is not switched on yet (no API key configured).' },
        503,
      );
    }

    let body: Record<string, unknown>;
    try {
      const raw = await c.req.json();
      body = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
    } catch {
      return c.json({ ok: false, error: 'bad_request', message: 'Invalid JSON.' }, 400);
    }

    const mode: Mode = body.mode === 'summary' ? 'summary' : 'grill';
    const ctxBlock = buildContextBlock(body.context);
    const system = mode === 'summary' ? summarySystem(ctxBlock) : grillSystem(ctxBlock);

    let convo = sanitizeMessages(body.messages);
    if (mode === 'grill') {
      // The coach speaks first, so seed an invisible kickoff turn if needed.
      if (convo.length === 0 || convo[0]!.role !== 'user') {
        convo = [
          { role: 'user', content: "Hi! I'm ready — start grilling me about my game." },
          ...convo,
        ];
      }
    } else {
      if (convo.length === 0) {
        convo = [{ role: 'user', content: 'Here is my game idea — please write up my plan.' }];
      }
      convo = [
        ...convo,
        {
          role: 'user',
          content:
            'We are done grilling. Write up my final game plan now, following your instructions exactly.',
        },
      ];
    }

    // OpenAI-compatible chat-completions shape: system prompt is the first message.
    const messages = [{ role: 'system', content: system }, ...convo];
    const baseUrl = deps.config.baseUrl.replace(/\/+$/, '');

    let upstream: GrillResponseLike;
    try {
      upstream = await deps.fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${deps.config.apiKey}`,
          'Content-Type': 'application/json',
          // Optional OpenRouter attribution headers (ignored by other providers):
          'HTTP-Referer': 'https://codeclub.wales',
          'X-Title': 'Code Club Wales Grill Me',
        },
        body: JSON.stringify({
          model: deps.config.model,
          messages,
          max_tokens: mode === 'summary' ? 1800 : 700,
          temperature: mode === 'summary' ? 0.6 : 0.8,
        }),
      });
    } catch (err) {
      console.error('grill error:', err);
      return c.json({ error: 'The coach had a hiccup. Give it a moment and try again.' }, 500);
    }

    if (!upstream.ok) {
      const detail = await upstream.text().catch(() => '');
      console.error('grill upstream error', upstream.status, detail.slice(0, 500));
      return c.json({ error: 'The coach had a hiccup. Give it a moment and try again.' }, 502);
    }

    let data: unknown;
    try {
      data = await upstream.json();
    } catch (err) {
      console.error('grill parse error:', err);
      return c.json({ error: 'The coach had a hiccup. Give it a moment and try again.' }, 502);
    }

    const text = extractText(data).trim();
    if (!text) {
      console.error('grill empty response', JSON.stringify(data).slice(0, 500));
      return c.json({ error: 'The coach went quiet. Try sending that again.' }, 502);
    }

    return c.json({ text }, 200);
  });

  return app;
}

/** Pull `choices[0].message.content` out of an untrusted upstream body. */
function extractText(data: unknown): string {
  if (typeof data !== 'object' || data === null) return '';
  const choices = (data as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return '';
  const first = choices[0];
  if (typeof first !== 'object' || first === null) return '';
  const message = (first as { message?: unknown }).message;
  if (typeof message !== 'object' || message === null) return '';
  const content = (message as { content?: unknown }).content;
  return typeof content === 'string' ? content : '';
}

export type GrillApp = ReturnType<typeof createGrillApp>;
