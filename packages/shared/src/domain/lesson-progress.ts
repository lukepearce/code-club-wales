/**
 * lesson-progress — the pure policy behind the `lesson_progress` table.
 *
 * Lessons are CONTENT in the SPA, not rows in a `lesson` table: each carries a
 * stable string `lessonId` slug baked into its code, paired with a `lessonType`.
 * This module is the single source of truth for that registry, for validating
 * the opaque `payload` envelope, and for the lifecycle-stamping DECISIONS the
 * API composes on every save.
 *
 * Pure: no DB, no clock, no network. The current time is INJECTED by callers
 * (`now`) so every stamping decision is deterministic and trivially testable.
 * The COORDINATOR (the lesson-progress slice) owns the side effects — it reads
 * the existing row, calls these helpers, and persists what they yield. This
 * module never touches persistence itself.
 */

// ---------------------------------------------------------------------------
// Lesson registry — the two lessons that write progress, as stable slugs.
// ---------------------------------------------------------------------------

/** Stable `lesson_id` slugs, baked into the lesson code in the SPA. */
export const LESSON_IDS = {
  questionCards: 'phase-0-question-cards',
  grillMe: 'phase-1-grill-me',
} as const;

/** The union of known lesson ids. */
export type LessonId = (typeof LESSON_IDS)[keyof typeof LESSON_IDS];

/** The `lesson_type` each lesson stamps alongside its payload. */
export const LESSON_TYPES = {
  questionCards: 'question-cards',
  grillMe: 'grill-me',
} as const;

/** The union of known lesson types. */
export type LessonType = (typeof LESSON_TYPES)[keyof typeof LESSON_TYPES];

/** A lesson's stable identity: its slug paired with its type. */
export interface LessonDefinition {
  readonly lessonId: LessonId;
  readonly lessonType: LessonType;
}

/**
 * The canonical registry of lessons that persist progress. The API validates
 * every incoming `(lessonId, lessonType)` against this list rather than
 * trusting the client.
 */
export const LESSON_REGISTRY: readonly LessonDefinition[] = [
  { lessonId: LESSON_IDS.questionCards, lessonType: LESSON_TYPES.questionCards },
  { lessonId: LESSON_IDS.grillMe, lessonType: LESSON_TYPES.grillMe },
];

/** True when `lessonId` is one of the registered lesson slugs. */
export function isKnownLessonId(lessonId: string): lessonId is LessonId {
  return LESSON_REGISTRY.some((lesson) => lesson.lessonId === lessonId);
}

/** The registered `lessonType` for `lessonId`, or `null` if the id is unknown. */
export function lessonTypeFor(lessonId: string): LessonType | null {
  const match = LESSON_REGISTRY.find((lesson) => lesson.lessonId === lessonId);
  return match ? match.lessonType : null;
}

/**
 * True when `lessonId` is known AND `lessonType` is exactly the type registered
 * for it. A known id with the wrong type is rejected, so the client cannot
 * mislabel a lesson's payload.
 */
export function isValidLessonPair(lessonId: string, lessonType: string): boolean {
  const expected = lessonTypeFor(lessonId);
  return expected !== null && expected === lessonType;
}

// ---------------------------------------------------------------------------
// Payload envelope validation — a plain object under a size cap.
// ---------------------------------------------------------------------------

/**
 * Maximum serialized size of a lesson payload, in UTF-8 bytes: 64 KiB. Real
 * payloads (question-card answers, a capped grill-me transcript + game plan)
 * are KB-scale, so this is generous headroom that still fails abusive writes
 * closed. Callers may override it per-lesson via {@link validatePayload}.
 */
export const MAX_PAYLOAD_BYTES = 64 * 1024;

/** The result of validating a raw payload envelope. */
export type PayloadValidation =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; reasons: string[] };

/**
 * True when `value` is a plain JSON object — not `null`, not an array, not a
 * class instance. The `payload` column is a JSON object envelope, so arrays and
 * primitives are rejected even though they are valid JSON.
 */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  if (Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * The serialized UTF-8 byte size of `payload`, or `null` when it cannot be
 * represented as JSON (e.g. `undefined`, a function, or a circular structure).
 * Never throws.
 */
export function payloadByteSize(payload: unknown): number | null {
  let json: string | undefined;
  try {
    json = JSON.stringify(payload);
  } catch {
    return null;
  }
  if (json === undefined) return null;
  return utf8ByteLength(json);
}

/**
 * Validate a raw payload envelope: it must be a plain object, serializable to
 * JSON, and at most `maxBytes` UTF-8 bytes once serialized. On success it yields
 * the same object narrowed to `Record<string, unknown>` for the caller to
 * persist.
 */
export function validatePayload(
  payload: unknown,
  maxBytes: number = MAX_PAYLOAD_BYTES,
): PayloadValidation {
  if (!isPlainObject(payload)) {
    return { ok: false, reasons: ['Payload must be a plain object.'] };
  }

  const size = payloadByteSize(payload);
  if (size === null) {
    return { ok: false, reasons: ['Payload could not be serialized to JSON.'] };
  }
  if (size > maxBytes) {
    return {
      ok: false,
      reasons: [`Payload exceeds the maximum size of ${maxBytes} bytes.`],
    };
  }

  return { ok: true, value: payload };
}

/**
 * Count the UTF-8 byte length of a string without depending on `TextEncoder` or
 * `Buffer`, keeping this module free of any DOM/Node lib types. Correct for the
 * well-formed strings `JSON.stringify` produces (lone surrogates are emitted as
 * ASCII `\uXXXX` escapes).
 */
function utf8ByteLength(str: string): number {
  let bytes = 0;
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      // A high surrogate followed by a low surrogate is one 4-byte code point.
      bytes += 4;
      i += 1;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

// ---------------------------------------------------------------------------
// Lifecycle stamping — started once, last_active every write, completed monotonic.
// ---------------------------------------------------------------------------

/** The three lifecycle timestamps a save persists on a `lesson_progress` row. */
export interface LessonLifecycleStamps {
  readonly started_at: Date;
  readonly last_active_at: Date;
  readonly completed_at: Date | null;
}

/**
 * The slice of an EXISTING row the stamping decisions read. Structural on
 * purpose so any row carrying these two columns satisfies it. `null` is passed
 * instead of this shape when no row exists yet (the first write).
 */
export interface ExistingLifecycle {
  readonly started_at: Date;
  readonly completed_at: Date | null;
}

/** The lifecycle-relevant part of a `PUT` body. */
export interface StampInput {
  /** Whether this save marks the lesson complete. Absent is treated as `false`. */
  readonly completed?: boolean;
}

/**
 * Decide the lifecycle stamps for a full-payload-replace write (the `PUT`
 * path), per the contract:
 *
 *  - `started_at` is stamped ONCE — on the first write (no existing row); later
 *    writes preserve the original.
 *  - `last_active_at` is stamped on EVERY write (always `now`).
 *  - `completed_at` is MONOTONIC — stamped the first time `completed: true`
 *    arrives and never cleared or moved by later saves, even one sending
 *    `completed: false`.
 */
export function stampWrite(
  existing: ExistingLifecycle | null,
  input: StampInput,
  now: Date,
): LessonLifecycleStamps {
  const started_at = existing ? existing.started_at : now;
  const last_active_at = now;

  let completed_at: Date | null;
  if (existing && existing.completed_at !== null) {
    // Already completed: monotonic, so later saves never clear or move it.
    completed_at = existing.completed_at;
  } else if (input.completed === true) {
    completed_at = now;
  } else {
    completed_at = null;
  }

  return { started_at, last_active_at, completed_at };
}

// ---------------------------------------------------------------------------
// Migration — import a legacy localStorage snapshot, insert only when no row.
// ---------------------------------------------------------------------------

/** The decision produced by {@link decideMigration}. */
export type MigrationDecision =
  | { insert: true; stamps: LessonLifecycleStamps }
  | { insert: false };

/**
 * Decide whether a legacy-snapshot migration should insert. Migration NEVER
 * overwrites existing progress (mirrors the DB's `ON CONFLICT DO NOTHING`): if a
 * row already exists the snapshot loses and nothing is written. Otherwise it
 * yields the stamps for a fresh row — `started_at` taken from the legacy
 * `startedAt` when supplied (else `now`), `last_active_at` = `now` (the import
 * is itself a write), and `completed_at` = `null` (the legacy snapshot carries
 * no completion in this schema).
 */
export function decideMigration(
  existing: ExistingLifecycle | null,
  startedAt: Date | null,
  now: Date,
): MigrationDecision {
  if (existing !== null) {
    return { insert: false };
  }
  return {
    insert: true,
    stamps: {
      started_at: startedAt ?? now,
      last_active_at: now,
      completed_at: null,
    },
  };
}
