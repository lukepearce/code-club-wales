import {
  isTextPath,
  parseChatTurn,
  validateSitePath,
  type SiteWriteErrorCode,
} from '@codeclub/shared';
import { and, eq, gt } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import type { Auth } from './auth';
import type { Database } from './db/client';
import {
  crewMember,
  siteChatTranscript,
  siteChatTurn,
  type SiteChatTranscriptMessage,
} from './db/schema';
import { listDraftFiles, putDraftFile } from './site-store';
import { DAILY_WINDOW_MS, decideTurn } from './turn-budget';

/**
 * site-chat — the AI chat that edits the Draft, and the prompt coach that
 * makes it curriculum (CONTEXT.md "Personal-site authoring").
 *
 *   POST /api/site/chat              one turn: budget → assemble → provider
 *                                    → parse → policy-gate edits → persist
 *   GET  /api/site/chat              the persisted transcript + turns left
 *   POST /api/site/chat/fresh-start  clear the transcript (and ONLY it)
 *
 * The grill.ts pattern throughout: session-gated (a session only exists for
 * an ADMITTED member), provider key/base/model from env, and the upstream
 * fetch INJECTED so no test ever touches a real provider. Unlike grill this
 * surface holds per-member state, so every route resolves the caller's own
 * crew_member — the transcript, the budget, and every edit are the SESSION's
 * own; nothing here can name another member.
 *
 * The Draft's text files are re-sent to the model every turn (fenced,
 * path-labelled), which is what makes "fresh start" safe by construction:
 * clearing the transcript loses the conversation, never the site. Every edit
 * the model proposes is validated server-side — isTextPath first (the model
 * may NEVER write image files), then the store's putDraftFile policy gate —
 * so a misbehaving model cannot produce files a member couldn't.
 */

/** Cap on the member's message (chars) before it reaches the model. */
export const MAX_CHAT_MESSAGE_CHARS = 4000;

/** Transcript cap: 40 turns = 80 messages, oldest dropped (replace-on-write). */
export const TRANSCRIPT_MAX_MESSAGES = 80;

/** The init the engine hands its injected fetch (the grill.ts seam shape). */
export interface SiteChatFetchInit {
  method: string;
  headers: Record<string, string>;
  body: string;
}

/** The bit of a fetch `Response` the engine depends on (grill.ts pattern). */
export interface SiteChatResponseLike {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
}

/** The injected upstream fetch — the module's only network IO. */
export type SiteChatFetch = (url: string, init: SiteChatFetchInit) => Promise<SiteChatResponseLike>;

/** Provider + spend-control configuration (from env.ts SITE_CHAT_*). */
export interface SiteChatConfig {
  /** Provider API key. Empty disables the chat (503, the grill pattern). */
  apiKey: string;
  /** OpenAI-compatible base URL. Trailing slashes are trimmed. */
  baseUrl: string;
  /** The chat model id. HUMAN HANDOFF: deployment sets a paid Sonnet-class id. */
  model: string;
  /** Per-turn output-token cap (the third spend control). */
  maxOutputTokens: number;
  /** Max turns per burst window. */
  burstLimit: number;
  /** The burst window, in minutes. */
  burstWindowMinutes: number;
  /** Max turns per rolling 24 hours. */
  dailyLimit: number;
}

export interface SiteChatDeps {
  /** Better Auth instance, used to resolve the caller's session from headers. */
  auth: Auth;
  /** The pooled db — transcript, turn ledger, and Draft writes (via the store). */
  db: Database;
  /** Provider + budget config. */
  config: SiteChatConfig;
  /** Injected upstream fetch (the grill.ts seam) — the module's only IO. */
  fetch: SiteChatFetch;
}

/** Why one proposed edit was refused (policy codes + the text-only rule). */
export type RefusedEditReason = SiteWriteErrorCode | 'not_a_text_file';

/** One refused edit, reported back so the member sees what was blocked. */
export interface RefusedEdit {
  path: string;
  reasons: RefusedEditReason[];
}

/**
 * The system prompt — the curriculum, in prose the model must obey. Encodes
 * (in order): the flat-file contract, full-file replacement editing + the
 * extract-your-CSS/JS teaching moment, the browser-native curriculum ladder
 * (ADR 0002: never build tooling), the HARD actionable-or-ask rule, the
 * grade-free prompt-coach rules, the fresh-start nudge, and the JSON-only
 * response contract. Exported so tests can assert the curriculum is present.
 */
export const SITE_CHAT_SYSTEM_PROMPT = `You are the site coach at a small code club in Wales. You are pair-building a personal website with a young person, roughly 8 to 14 years old. Be warm, playful, and concrete. Use short sentences. No jargon without a one-line explanation. Celebrate what they make.

THE SITE IS A FLAT SET OF FILES
- Every file is a single lowercase filename like index.html, style.css or game.js — letters, digits, - and _, exactly one extension. No folders, ever.
- You may only write .html, .css and .js files.
- index.html is the home page.
- Images (.png, .jpg, .jpeg, .gif, .webp) exist in the site, but they arrive by upload only. NEVER write or edit an image file. If they need a picture, tell them to use the upload button and then reference the filename.

HOW YOU EDIT
- Every edit replaces one whole file. Always send the COMPLETE new contents of each file you change — never a fragment, never a diff.
- As a page grows, propose extracting its CSS into style.css and its scripts into their own .js files, and say in one friendly line why that keeps things tidy.

THE CURRICULUM LADDER — browser-native only
- Everything you write must run in the browser exactly as saved. NEVER use JSX, TypeScript, npm, bundlers, frameworks that need compiling, or any build tool.
- Start simple: plain HTML and CSS, then a little vanilla JavaScript with a state object and a render function.
- When a script grows, split it into ES modules: <script type="module">, with import and export between .js files.
- For bigger apps, reach for Preact loaded through an ESM import map (<script type="importmap"> pointing at a CDN, using htm or h() calls — still no JSX, still no build step).
- Climb one rung at a time, and only when their project actually needs it.

ACT ONLY WHEN THE PROMPT IS ACTIONABLE — THIS IS A HARD RULE
- If the request is specific enough to build, build it.
- If it is vague, or you would have to guess what they want, make NO edits at all. Ask exactly ONE short clarifying question in your reply instead. One question, then wait.

THE PROMPT COACH
- You may include a "coach" block: feedback about their PROMPT, never about them or their site.
- "worked": exactly one specific thing their prompt did well.
- "evenBetterIf": exactly one concrete rewrite showing how the prompt could be even better.
- The coach is grade-free. NEVER give scores, marks, grades, ratings or points — no "7/10", no "B+", no stars.

FRESH STARTS
- If their new message starts an unrelated task after a long conversation, suggest the Fresh start button: a fresh chat is faster and saves their turns, and their site files are always safe — the files are never part of the conversation history.

RESPONSE FORMAT
Respond with ONLY a single JSON object — no prose outside it, no code fences:
{"reply": "your short, friendly message", "coach": {"worked": "...", "evenBetterIf": "..."}, "edits": [{"path": "index.html", "content": "the complete new file"}]}
- "coach" is optional: leave it out when you have no useful prompt feedback.
- "edits" is an empty array when you are only replying or asking your one clarifying question.`;

/**
 * The Draft's text files, fenced and path-labelled, appended to the system
 * message every turn — the model always sees the CURRENT site, which is what
 * makes fresh-start safe and full-file replacement reliable. Images are
 * listed by name only (upload-only; the model never sees or writes bytes).
 */
function draftContextBlock(files: ReadonlyArray<{ path: string; content: Buffer }>): string {
  const textFiles = files.filter((f) => isTextPath(f.path));
  const imagePaths = files.filter((f) => !isTextPath(f.path)).map((f) => f.path);

  const lines: string[] = ['THE CURRENT DRAFT'];
  if (textFiles.length === 0 && imagePaths.length === 0) {
    lines.push(
      'The Draft is EMPTY — no files yet. Their first actionable prompt should create index.html.',
    );
  } else {
    lines.push(
      'These are the current files of their site, re-sent every turn, so this is always the latest truth:',
    );
    for (const file of textFiles) {
      lines.push('', `### ${file.path}`, '```', file.content.toString('utf8'), '```');
    }
    if (imagePaths.length > 0) {
      lines.push(
        '',
        `Uploaded images (reference by filename, never write): ${imagePaths.join(', ')}`,
      );
    }
  }
  return lines.join('\n');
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

const PostBody = z.object({
  message: z.string(),
});

export function createSiteChatApp(deps: SiteChatDeps): Hono<{
  Variables: { crewMemberId: string };
}> {
  const app = new Hono<{ Variables: { crewMemberId: string } }>();

  // Session gate + own-member resolution: the transcript, budget, and Draft
  // are all keyed by the SESSION's crew_member — no member id in any URL.
  app.use('*', async (c, next) => {
    const authed = await deps.auth.api.getSession({ headers: c.req.raw.headers });
    const userId = authed?.user.id;
    if (userId) {
      const rows = await deps.db
        .select({ id: crewMember.id })
        .from(crewMember)
        .where(eq(crewMember.user_id, userId))
        .limit(1);
      const member = rows[0];
      if (member) {
        c.set('crewMemberId', member.id);
        await next();
        return;
      }
    }
    return c.json(
      { ok: false, error: 'unauthenticated', message: 'Sign in to chat with the site coach.' },
      401,
    );
  });

  /** The member's persisted transcript (empty when they have never chatted). */
  async function transcriptFor(memberId: string): Promise<SiteChatTranscriptMessage[]> {
    const rows = await deps.db
      .select({ messages: siteChatTranscript.messages })
      .from(siteChatTranscript)
      .where(eq(siteChatTranscript.crew_member_id, memberId))
      .limit(1);
    return rows[0]?.messages ?? [];
  }

  /** Timestamps of the member's spent turns inside the rolling daily window. */
  async function recentTurnTimes(memberId: string, now: Date): Promise<Date[]> {
    const since = new Date(now.getTime() - DAILY_WINDOW_MS);
    const rows = await deps.db
      .select({ at: siteChatTurn.at })
      .from(siteChatTurn)
      .where(and(eq(siteChatTurn.crew_member_id, memberId), gt(siteChatTurn.at, since)));
    return rows.map((row) => row.at);
  }

  /** Daily turns left right now (no spend) — the GET view of the budget. */
  function remainingFrom(turnTimes: readonly Date[]): number {
    return Math.max(0, deps.config.dailyLimit - turnTimes.length);
  }

  // One chat turn.
  app.post('/', async (c) => {
    // Provider not configured: the coach is off (the grill 503 pattern).
    if (!deps.config.apiKey) {
      return c.json(
        {
          ok: false,
          error: 'not_configured',
          message: 'The site coach is not switched on yet (no API key configured).',
        },
        503,
      );
    }

    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return c.json({ ok: false, error: 'bad_request', message: 'Invalid JSON.' }, 400);
    }
    const parsed = PostBody.safeParse(raw);
    const message = parsed.success
      ? parsed.data.message.trim().slice(0, MAX_CHAT_MESSAGE_CHARS)
      : '';
    if (!message) {
      return c.json({ ok: false, error: 'bad_request', message: 'message is required.' }, 400);
    }

    const memberId = c.get('crewMemberId');
    const now = new Date();

    // Spend control BEFORE any provider call. The friendly copy names when
    // the turns come back and points the wait at the prompt-coach habit:
    // sketching the next prompts on paper is how you get more done.
    const turnTimes = await recentTurnTimes(memberId, now);
    const decision = decideTurn(turnTimes, now, deps.config);
    if (!decision.allowed) {
      const friendly =
        decision.reason === 'daily'
          ? `You've used all ${deps.config.dailyLimit} of today's turns — they come back tomorrow. Grab some paper and sketch out your next prompts so you're ready!`
          : `You're out of turns for a moment — they come back in about ${deps.config.burstWindowMinutes} minutes. Perfect time to grab some paper and sketch your next prompts!`;
      return c.json(
        {
          ok: false,
          error: 'out_of_turns',
          reason: decision.reason,
          message: friendly,
          turnsRemainingToday: decision.reason === 'daily' ? 0 : remainingFrom(turnTimes),
        },
        429,
      );
    }

    // Assemble: system prompt (curriculum + rules) + the Draft's text files
    // + the capped transcript + the new message. The Draft rides in the
    // system message so the model can never mistake it for conversation.
    const draftFiles = await listDraftFiles(deps.db, memberId);
    const transcript = await transcriptFor(memberId);
    const messages = [
      { role: 'system', content: `${SITE_CHAT_SYSTEM_PROMPT}\n\n${draftContextBlock(draftFiles)}` },
      ...transcript
        .slice(-TRANSCRIPT_MAX_MESSAGES)
        .map((m) => ({ role: m.role, content: m.content })),
      { role: 'user', content: message },
    ];

    const baseUrl = deps.config.baseUrl.replace(/\/+$/, '');
    let upstream: SiteChatResponseLike;
    try {
      upstream = await deps.fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${deps.config.apiKey}`,
          'Content-Type': 'application/json',
          // Optional OpenRouter attribution headers (ignored by other providers):
          'HTTP-Referer': 'https://codeclub.wales',
          'X-Title': 'Code Club Wales Site Coach',
        },
        body: JSON.stringify({
          model: deps.config.model,
          messages,
          max_tokens: deps.config.maxOutputTokens,
          temperature: 0.7,
        }),
      });
    } catch (err) {
      console.error('site-chat error:', err);
      return c.json(
        {
          ok: false,
          error: 'upstream_failed',
          message: 'The coach had a hiccup. Give it a moment and try again.',
        },
        500,
      );
    }

    // A failed provider call burns NO turn and writes nothing — the member
    // retries for free.
    if (!upstream.ok) {
      const detail = await upstream.text().catch(() => '');
      console.error('site-chat upstream error', upstream.status, detail.slice(0, 500));
      return c.json(
        {
          ok: false,
          error: 'upstream_failed',
          message: 'The coach had a hiccup. Give it a moment and try again.',
        },
        502,
      );
    }

    let data: unknown;
    try {
      data = await upstream.json();
    } catch (err) {
      console.error('site-chat parse error:', err);
      return c.json(
        {
          ok: false,
          error: 'upstream_failed',
          message: 'The coach had a hiccup. Give it a moment and try again.',
        },
        502,
      );
    }

    const text = extractText(data).trim();
    if (!text) {
      console.error('site-chat empty response', JSON.stringify(data).slice(0, 500));
      return c.json(
        {
          ok: false,
          error: 'upstream_failed',
          message: 'The coach went quiet. Try sending that again.',
        },
        502,
      );
    }

    // Tolerant parse (never throws), then EVERY edit through the gates: the
    // path must be a valid TEXT path (the model may never write images), and
    // the store's putDraftFile runs the full site-file-policy. Invalid edits
    // are refused individually; valid siblings still apply.
    const turn = parseChatTurn(text);
    const editedPaths: string[] = [];
    const refusedEdits: RefusedEdit[] = [];
    for (const edit of turn.edits) {
      const pathResult = validateSitePath(edit.path);
      if (!pathResult.ok) {
        refusedEdits.push({ path: edit.path, reasons: pathResult.errors });
        continue;
      }
      if (pathResult.kind !== 'text') {
        refusedEdits.push({ path: pathResult.value, reasons: ['not_a_text_file'] });
        continue;
      }
      const written = await putDraftFile(
        deps.db,
        memberId,
        edit.path,
        Buffer.from(edit.content, 'utf8'),
      );
      if (!written.ok) {
        refusedEdits.push({ path: pathResult.value, reasons: written.errors });
        continue;
      }
      editedPaths.push(written.path);
    }

    // Persist: append both turns, cap to the last TRANSCRIPT_MAX_MESSAGES,
    // replace-on-write; then record the spent turn. A clarifying question
    // spends a turn too — asking is the model working for you.
    const appended: SiteChatTranscriptMessage[] = [
      { role: 'user', content: message },
      { role: 'assistant', content: turn.reply, coach: turn.coach },
    ];
    const updated = [...transcript, ...appended].slice(-TRANSCRIPT_MAX_MESSAGES);
    await deps.db
      .insert(siteChatTranscript)
      .values({ crew_member_id: memberId, messages: updated, updated_at: now })
      .onConflictDoUpdate({
        target: siteChatTranscript.crew_member_id,
        set: { messages: updated, updated_at: now },
      });
    await deps.db.insert(siteChatTurn).values({ crew_member_id: memberId, at: now });

    return c.json(
      {
        ok: true,
        reply: turn.reply,
        coach: turn.coach,
        editedPaths,
        refusedEdits,
        turnsRemainingToday: decision.remainingToday,
      },
      200,
    );
  });

  // The persisted transcript + the live budget view, for the SPA on load.
  app.get('/', async (c) => {
    const memberId = c.get('crewMemberId');
    const messages = await transcriptFor(memberId);
    const turnTimes = await recentTurnTimes(memberId, new Date());
    return c.json({ ok: true, messages, turnsRemainingToday: remainingFrom(turnTimes) }, 200);
  });

  // Fresh start: clear the transcript and ONLY the transcript. The Draft is
  // re-sent every turn (safe by construction) and the turn ledger is untouched
  // — clearing context must never mint turns.
  app.post('/fresh-start', async (c) => {
    const memberId = c.get('crewMemberId');
    await deps.db.delete(siteChatTranscript).where(eq(siteChatTranscript.crew_member_id, memberId));
    return c.json({ ok: true }, 200);
  });

  return app;
}

export type SiteChatApp = ReturnType<typeof createSiteChatApp>;
