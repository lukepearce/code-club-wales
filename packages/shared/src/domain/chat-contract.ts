import { MAX_TEXT_FILE_BYTES, normaliseSitePath } from './site-file-policy.js';

/**
 * Chat contract — tolerant parsing of the site-chat model's structured turn.
 *
 * The AI site coach is asked to respond with ONLY a JSON object:
 *
 *   { "reply": string,
 *     "coach"?: { "worked": string, "evenBetterIf": string },
 *     "edits"?: [{ "path": string, "content": string }] }
 *
 * Models misbehave, so parseChatTurn NEVER throws and ALWAYS yields a usable
 * `{ reply, coach, edits }` shape: it strips markdown code fences by lifting
 * the outermost `{...}` span out of the raw text, tolerates missing or partial
 * fields (a malformed coach is dropped whole; malformed edit entries are
 * dropped individually), and when no JSON can be extracted at all it falls
 * back to treating the whole response as a plain-text reply — the kid still
 * sees SOMETHING friendly, never an error page.
 *
 * Size guards keep a runaway model bounded: the reply and coach fields are
 * truncated, excess edits are dropped, and any single edit whose content
 * exceeds the text-file cap is dropped (truncating a file would corrupt it).
 * Edit paths are normalised here but NOT validated — validation happens at
 * apply time, where the API's policy gate refuses anything a member couldn't
 * write themselves.
 *
 * Pure: no IO, no provider types — the API's chat engine composes this with
 * the site-file-policy gate; nothing here can touch a Draft.
 */

/** Character cap on the model's conversational reply. */
export const MAX_CHAT_REPLY_CHARS = 8000;

/** Character cap on each coach field (one thing that worked / one rewrite). */
export const MAX_CHAT_COACH_FIELD_CHARS = 500;

/** Maximum edits accepted from a single turn (the first N are kept). */
export const MAX_CHAT_EDITS = 10;

/**
 * Character cap on one edit's content, aligned with the text-file byte cap.
 * Chars ≤ bytes in UTF-8, so anything over this cap could never be written;
 * the byte-accurate check happens at apply time.
 */
export const MAX_CHAT_EDIT_CONTENT_CHARS = MAX_TEXT_FILE_BYTES;

/** The prompt-coach block: feedback about the PROMPT, never about the site. */
export interface ChatCoach {
  /** Exactly one specific thing the prompt did well. */
  worked: string;
  /** Exactly one concrete rewrite showing how it could be even better. */
  evenBetterIf: string;
}

/** One full-file replacement the model proposes (path normalised, unvalidated). */
export interface ChatEdit {
  path: string;
  content: string;
}

/** A parsed chat turn — always fully populated, never partial. */
export interface ChatTurn {
  reply: string;
  coach: ChatCoach | null;
  edits: ChatEdit[];
}

/**
 * The outermost `{...}` span of the raw text parsed as JSON, or null when no
 * such span parses. Taking first-`{` to last-`}` strips markdown code fences
 * and any prose around the object for free; plain-text replies that merely
 * mention braces fail JSON.parse and fall through to the text fallback.
 */
function extractJsonObject(raw: string): Record<string, unknown> | null {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  return parsed as Record<string, unknown>;
}

/** The coach block, or null when missing/malformed (dropped whole). */
function parseCoach(raw: unknown): ChatCoach | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { worked, evenBetterIf } = raw as { worked?: unknown; evenBetterIf?: unknown };
  if (typeof worked !== 'string' || typeof evenBetterIf !== 'string') return null;
  const workedTrimmed = worked.trim().slice(0, MAX_CHAT_COACH_FIELD_CHARS);
  const evenBetterTrimmed = evenBetterIf.trim().slice(0, MAX_CHAT_COACH_FIELD_CHARS);
  // A coach block with an empty half teaches nothing — drop it whole.
  if (!workedTrimmed || !evenBetterTrimmed) return null;
  return { worked: workedTrimmed, evenBetterIf: evenBetterTrimmed };
}

/** Well-formed, size-guarded edits; malformed entries dropped individually. */
function parseEdits(raw: unknown): ChatEdit[] {
  if (!Array.isArray(raw)) return [];
  const edits: ChatEdit[] = [];
  for (const entry of raw) {
    if (edits.length >= MAX_CHAT_EDITS) break;
    if (typeof entry !== 'object' || entry === null) continue;
    const { path, content } = entry as { path?: unknown; content?: unknown };
    if (typeof path !== 'string' || typeof content !== 'string') continue;
    const normalised = normaliseSitePath(path);
    if (!normalised) continue;
    // Oversized content is dropped, not truncated — half a file is corruption.
    if (content.length > MAX_CHAT_EDIT_CONTENT_CHARS) continue;
    edits.push({ path: normalised, content });
  }
  return edits;
}

/** The plain-text fallback: the whole raw response becomes the reply. */
function textFallback(raw: string): ChatTurn {
  return { reply: raw.trim().slice(0, MAX_CHAT_REPLY_CHARS), coach: null, edits: [] };
}

/**
 * Parse the model's raw completion into a usable turn. Never throws.
 *
 * Fallback ladder: extractable JSON object → field-tolerant parse; JSON whose
 * fields yield NOTHING usable (no reply string, no coach, no edits) → treated
 * like unparseable text, so the kid sees the model's actual words rather than
 * an empty bubble; no JSON at all → the raw text is the reply.
 */
export function parseChatTurn(raw: string): ChatTurn {
  const parsed = extractJsonObject(raw);
  if (parsed == null) return textFallback(raw);

  const coach = parseCoach(parsed.coach);
  const edits = parseEdits(parsed.edits);
  const reply =
    typeof parsed.reply === 'string' ? parsed.reply.trim().slice(0, MAX_CHAT_REPLY_CHARS) : null;

  if (reply == null && coach == null && edits.length === 0) return textFallback(raw);

  return { reply: reply ?? '', coach, edits };
}
