// Client for the lesson-progress API (the signed-in Crew member's persistence
// surface) plus the one-time localStorage migration and the lesson catalogue the
// /lessons index renders. Server is the source of truth: ongoing progress is no
// longer written to localStorage — it is saved via PUT and read back via GET.
//
// The lesson id/type slugs come from @codeclub/shared so the SPA and API agree on
// the exact registry, never a stray string literal.

import { LESSON_IDS, LESSON_TYPES } from '@codeclub/shared';
import { API_URL } from './api';

/** A lesson_progress row as the API serialises it (camelCase, ISO timestamps). */
export interface LessonProgressView {
  lessonId: string;
  lessonType: string;
  startedAt: string;
  lastActiveAt: string;
  completedAt: string | null;
  payload: Record<string, unknown>;
}

/** TanStack Query key for the whole-list read (shared by the index page). */
export const LESSON_PROGRESS_KEY = ['lesson-progress'] as const;

/** TanStack Query key for one lesson's row (used by a lesson page to hydrate). */
export function lessonProgressDetailKey(lessonId: string): readonly [string, string] {
  return ['lesson-progress', lessonId] as const;
}

const JSON_HEADERS = { 'content-type': 'application/json' } as const;

/** GET /api/lesson-progress — every row for the signed-in member. Throws on error. */
export async function fetchLessonProgressList(): Promise<LessonProgressView[]> {
  const res = await fetch(`${API_URL}/api/lesson-progress`, {
    credentials: 'include',
    headers: JSON_HEADERS,
  });
  if (!res.ok) {
    throw new Error('Could not load your lessons.');
  }
  const body = (await res.json()) as { ok: true; progress: LessonProgressView[] };
  return body.progress;
}

/** GET /api/lesson-progress/:lessonId — one row, or null when none exists. Throws on error. */
export async function fetchLessonProgress(lessonId: string): Promise<LessonProgressView | null> {
  const res = await fetch(`${API_URL}/api/lesson-progress/${encodeURIComponent(lessonId)}`, {
    credentials: 'include',
    headers: JSON_HEADERS,
  });
  if (!res.ok) {
    throw new Error('Could not load your progress.');
  }
  const body = (await res.json()) as { ok: true; progress: LessonProgressView | null };
  return body.progress;
}

/** A full-payload-replace save. `completed:true` marks the lesson done (monotonic). */
export interface SaveLessonInput {
  lessonId: string;
  lessonType: string;
  payload: Record<string, unknown>;
  completed?: boolean;
}

/** PUT /api/lesson-progress/:lessonId — debounced full-payload replace. Throws on error. */
export async function saveLessonProgress(input: SaveLessonInput): Promise<LessonProgressView> {
  const res = await fetch(`${API_URL}/api/lesson-progress/${encodeURIComponent(input.lessonId)}`, {
    method: 'PUT',
    credentials: 'include',
    headers: JSON_HEADERS,
    body: JSON.stringify({
      lessonType: input.lessonType,
      payload: input.payload,
      completed: input.completed,
    }),
  });
  if (!res.ok) {
    throw new Error('Could not save your progress.');
  }
  const body = (await res.json()) as { ok: true; progress: LessonProgressView };
  return body.progress;
}

// ---------------------------------------------------------------------------
// localStorage migration — import a legacy phase-0 snapshot exactly once.
//
// Contract (CONTEXT.md): if the legacy key exists AND its migration flag is
// absent, POST it to /migrate; on success set the flag (a plain timestamp
// string, one flag per lesson, NOT per-user). NEVER delete the legacy key —
// it is kept as a safety net.
// ---------------------------------------------------------------------------

const PHASE0_LEGACY_KEY = 'codeclub-phase0-cards-solo';
const PHASE0_MIGRATED_FLAG = 'codeclub-phase0-cards-migrated';

// In-session guard so the dashboard and the lessons index (which both fire the
// migration on load) never race a double POST. The persisted flag guards across
// sessions; this guards within one.
let phase0MigrationInFlight = false;

/**
 * Fire the phase-0 localStorage migration once. No-op (returns false) when the
 * flag is already set, when there is no legacy snapshot, or on any failure
 * (leaving the flag unset so a later load retries). Returns true only when the
 * server actually inserted a new row, so the caller can refresh the list.
 */
export async function migratePhase0FromLocalStorage(): Promise<boolean> {
  if (phase0MigrationInFlight) return false;
  if (typeof window === 'undefined') return false;

  let raw: string | null;
  try {
    if (window.localStorage.getItem(PHASE0_MIGRATED_FLAG)) return false;
    raw = window.localStorage.getItem(PHASE0_LEGACY_KEY);
  } catch {
    // Storage blocked (private mode etc.) — nothing to migrate.
    return false;
  }
  if (!raw) return false;

  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return false;
  }
  // The envelope must be a plain object for the API to accept it.
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    return false;
  }

  phase0MigrationInFlight = true;
  try {
    const res = await fetch(`${API_URL}/api/lesson-progress/migrate`, {
      method: 'POST',
      credentials: 'include',
      headers: JSON_HEADERS,
      body: JSON.stringify({
        lessonId: LESSON_IDS.questionCards,
        lessonType: LESSON_TYPES.questionCards,
        payload,
      }),
    });
    if (!res.ok) {
      // Leave the flag unset and let a later load retry.
      phase0MigrationInFlight = false;
      return false;
    }
    // Success (migrated true or false — the server already holds progress either
    // way): set the flag so this browser never refires. The legacy key stays.
    try {
      window.localStorage.setItem(PHASE0_MIGRATED_FLAG, new Date().toISOString());
    } catch {
      // If we cannot persist the flag we simply may retry next load — harmless
      // (the server side is idempotent).
    }
    const body = (await res.json()) as { ok: boolean; migrated: boolean };
    return body.migrated === true;
  } catch {
    phase0MigrationInFlight = false;
    return false;
  }
}

// ---------------------------------------------------------------------------
// Lesson catalogue — what the /lessons index lists. Lessons are CONTENT in the
// SPA, so this is a hand-maintained list, not a DB read.
// ---------------------------------------------------------------------------

export interface LessonCatalogEntry {
  lessonId: string;
  lessonType: string;
  phase: string;
  title: string;
  blurb: string;
  /** Available to open now (ported into the SPA), or still to come. */
  available: boolean;
  /** Router path when available. */
  to?: string;
}

export const LESSON_CATALOG: readonly LessonCatalogEntry[] = [
  {
    lessonId: LESSON_IDS.questionCards,
    lessonType: LESSON_TYPES.questionCards,
    phase: 'Phase 0',
    title: 'Question Cards',
    blurb:
      'Draw a deck of design questions — blue sky, definition, constraint, stress test — and sketch out the game you want to build.',
    available: true,
    to: '/lessons/phase-0-question-cards',
  },
  {
    lessonId: LESSON_IDS.grillMe,
    lessonType: LESSON_TYPES.grillMe,
    phase: 'Phase 1',
    title: 'Grill Me',
    blurb: 'An AI coach interviews you about your answers and helps you shape a real game plan.',
    available: false,
  },
];
