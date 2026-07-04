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
// localStorage migration — import a legacy lesson snapshot exactly once.
//
// Contract (CONTEXT.md): if the legacy key exists AND its migration flag is
// absent, POST it to /migrate; on success set the flag (a plain timestamp
// string, one flag per lesson, NOT per-user). NEVER delete the legacy key —
// it is kept as a safety net. Both lessons that used localStorage (the
// question-card deck and the grill-me session) migrate the same way, so the
// mechanism lives in one generic helper below and each lesson supplies its keys.
// ---------------------------------------------------------------------------

interface LegacyMigration {
  /** The old localStorage key holding the snapshot. */
  legacyKey: string;
  /** The one-per-lesson (not per-user) flag set after a successful migrate. */
  migratedFlag: string;
  /** The lesson this snapshot belongs to. */
  lessonId: string;
  lessonType: string;
}

const PHASE0_MIGRATION: LegacyMigration = {
  legacyKey: 'codeclub-phase0-cards-solo',
  migratedFlag: 'codeclub-phase0-cards-migrated',
  lessonId: LESSON_IDS.questionCards,
  lessonType: LESSON_TYPES.questionCards,
};

const PHASE1_MIGRATION: LegacyMigration = {
  legacyKey: 'codeclub-phase1-grill-solo',
  migratedFlag: 'codeclub-phase1-grill-migrated',
  lessonId: LESSON_IDS.grillMe,
  lessonType: LESSON_TYPES.grillMe,
};

// In-session guard (keyed by legacy key) so the several places that fire a
// migration on load never race a double POST. The persisted flag guards across
// sessions; this guards within one.
const migrationInFlight: Record<string, boolean> = {};

/**
 * Fire a legacy localStorage migration once. No-op (returns false) when the flag
 * is already set, when there is no legacy snapshot, or on any failure (leaving
 * the flag unset so a later load retries). Returns true only when the server
 * actually inserted a new row, so the caller can refresh the list.
 */
async function migrateLegacyLesson(m: LegacyMigration): Promise<boolean> {
  if (migrationInFlight[m.legacyKey]) return false;
  if (typeof window === 'undefined') return false;

  let raw: string | null;
  try {
    if (window.localStorage.getItem(m.migratedFlag)) return false;
    raw = window.localStorage.getItem(m.legacyKey);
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

  migrationInFlight[m.legacyKey] = true;
  try {
    const res = await fetch(`${API_URL}/api/lesson-progress/migrate`, {
      method: 'POST',
      credentials: 'include',
      headers: JSON_HEADERS,
      body: JSON.stringify({ lessonId: m.lessonId, lessonType: m.lessonType, payload }),
    });
    if (!res.ok) {
      // Leave the flag unset and let a later load retry.
      migrationInFlight[m.legacyKey] = false;
      return false;
    }
    // Success (migrated true or false — the server already holds progress either
    // way): set the flag so this browser never refires. The legacy key stays.
    try {
      window.localStorage.setItem(m.migratedFlag, new Date().toISOString());
    } catch {
      // If we cannot persist the flag we simply may retry next load — harmless
      // (the server side is idempotent).
    }
    const body = (await res.json()) as { ok: boolean; migrated: boolean };
    return body.migrated === true;
  } catch {
    migrationInFlight[m.legacyKey] = false;
    return false;
  }
}

/** Fire the one-time phase-0 (question cards) localStorage migration. */
export function migratePhase0FromLocalStorage(): Promise<boolean> {
  return migrateLegacyLesson(PHASE0_MIGRATION);
}

/** Fire the one-time phase-1 (grill-me session) localStorage migration. */
export function migratePhase1FromLocalStorage(): Promise<boolean> {
  return migrateLegacyLesson(PHASE1_MIGRATION);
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
  /** Card accent colour, mirroring the static site's per-lesson card colours. */
  accent: 'coral' | 'ink' | 'gold' | 'sage';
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
    accent: 'coral',
    available: true,
    to: '/lessons/phase-0-question-cards',
  },
  {
    lessonId: LESSON_IDS.grillMe,
    lessonType: LESSON_TYPES.grillMe,
    phase: 'Phase 1',
    title: 'Grill Me',
    blurb: 'An AI coach interviews you about your answers and helps you shape a real game plan.',
    accent: 'ink',
    available: true,
    to: '/lessons/phase-1-grill-me',
  },
];
