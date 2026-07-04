import {
  decideMigration,
  type ExistingLifecycle,
  isValidLessonPair,
  stampWrite,
  validatePayload,
} from '@codeclub/shared';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import type { Auth } from './auth';
import type { Database } from './db/client';
import { crewMember, lessonProgress, type LessonProgress } from './db/schema';

/**
 * lesson-progress — the signed-in Crew member's lesson persistence surface.
 *
 * Four routes replace the old localStorage save for the two lessons that keep
 * progress (question-cards, grill-me):
 *   GET  /                    list every row for the signed-in member
 *   GET  /:lessonId           one row (or null) for the signed-in member
 *   PUT  /:lessonId           full-payload-replace upsert (debounced save)
 *   POST /migrate             import a legacy localStorage snapshot, once
 *
 * Session gating IS the whole gate: a session only ever exists for an ADMITTED
 * Crew member (the Admission gate refuses to mint one for a pending member), so
 * requiring a valid session is sufficient — there is no per-row authorisation to
 * do beyond scoping every query to the caller's own crew_member. A route never
 * trusts a client-supplied member id; it resolves crew_member.id from the
 * session's user id in the gate below, so a member can only ever read or write
 * their OWN progress.
 *
 * COMPOSES the pure lesson-progress domain module (@codeclub/shared): the
 * registry validates every (lessonId, lessonType) pair, validatePayload owns the
 * opaque-envelope policy (plain object under a 64 KiB cap), and stampWrite /
 * decideMigration own every lifecycle-timestamp decision. This module owns only
 * the side effects — reading the existing row and persisting what the pure
 * helpers yield.
 *
 * Mounted by the main app at /api/lesson-progress, so the parent's CORS
 * middleware (/api/*) already applies.
 */

export interface LessonProgressDeps {
  /** Better Auth instance, used to resolve the caller's session from headers. */
  auth: Auth;
  /** The pooled db, for reading/upserting lesson_progress rows. */
  db: Database;
}

/** Per-request state the gate resolves once and the routes read. */
interface Variables {
  /** The signed-in member's crew_member.id (NOT the Better Auth user id). */
  crewMemberId: string;
}

/** A lesson_progress row as JSON: camelCase keys, ISO-string timestamps. */
export interface LessonProgressView {
  lessonId: string;
  lessonType: string;
  startedAt: string;
  lastActiveAt: string;
  completedAt: string | null;
  payload: Record<string, unknown>;
}

function toView(row: LessonProgress): LessonProgressView {
  return {
    lessonId: row.lesson_id,
    lessonType: row.lesson_type,
    startedAt: row.started_at.toISOString(),
    lastActiveAt: row.last_active_at.toISOString(),
    completedAt: row.completed_at ? row.completed_at.toISOString() : null,
    payload: row.payload,
  };
}

/** PUT body: a full-payload-replace save. `payload` is envelope-validated. */
const PutBody = z.object({
  lessonType: z.string(),
  // Opaque: structure is left to validatePayload (plain object under the cap),
  // keeping ALL payload policy in the one shared domain module.
  payload: z.unknown(),
  completed: z.boolean().optional(),
});

/** POST /migrate body: a legacy localStorage snapshot to import once. */
const MigrateBody = z.object({
  lessonId: z.string(),
  lessonType: z.string(),
  payload: z.unknown(),
  // The legacy snapshot's original start time, if the client kept one. ISO
  // string; validated to a real Date below.
  startedAt: z.string().optional(),
});

export function createLessonProgressApp(deps: LessonProgressDeps): Hono<{ Variables: Variables }> {
  const app = new Hono<{ Variables: Variables }>();

  // The session gate. Runs before every route below. A caller is allowed through
  // only with a valid session that resolves to a crew_member; the member's own
  // crew_member.id is stashed for the routes so no query ever trusts a
  // client-supplied id. Anyone without a session (or, defensively, a session
  // whose user has no crew_member) is refused with 401.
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
      { ok: false, error: 'unauthenticated', message: 'Sign in to track lesson progress.' },
      401,
    );
  });

  // List every lesson_progress row for the signed-in member.
  app.get('/', async (c) => {
    const crewMemberId = c.get('crewMemberId');
    const rows = await deps.db
      .select()
      .from(lessonProgress)
      .where(eq(lessonProgress.crew_member_id, crewMemberId));
    return c.json({ ok: true, progress: rows.map(toView) }, 200);
  });

  // One lesson's progress for the signed-in member, or null when none exists.
  app.get('/:lessonId', async (c) => {
    const crewMemberId = c.get('crewMemberId');
    const lessonId = c.req.param('lessonId');
    const row = await findRow(deps.db, crewMemberId, lessonId);
    return c.json({ ok: true, progress: row ? toView(row) : null }, 200);
  });

  // Full-payload-replace upsert (last-write-wins per member+lesson). started_at
  // is stamped only on the first write; last_active_at advances every write;
  // completed_at is stamped when completed:true first arrives and is monotonic
  // thereafter — the pure stampWrite owns all three decisions.
  app.put('/:lessonId', async (c) => {
    const crewMemberId = c.get('crewMemberId');
    const lessonId = c.req.param('lessonId');

    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return c.json({ ok: false, error: 'bad_request', message: 'Invalid JSON.' }, 400);
    }
    const parsed = PutBody.safeParse(raw);
    if (!parsed.success) {
      return c.json(
        { ok: false, error: 'bad_request', message: 'lessonType and payload are required.' },
        400,
      );
    }
    const { lessonType, payload: rawPayload, completed } = parsed.data;

    if (!isValidLessonPair(lessonId, lessonType)) {
      return c.json(
        {
          ok: false,
          error: 'invalid_lesson',
          message: 'Unknown lesson or mismatched lesson type.',
        },
        422,
      );
    }
    const validation = validatePayload(rawPayload);
    if (!validation.ok) {
      return c.json({ ok: false, error: 'invalid_payload', reasons: validation.reasons }, 422);
    }
    const payload = validation.value;

    const now = new Date();
    const existing = await lifecycleOf(deps.db, crewMemberId, lessonId);
    const stamps = stampWrite(existing, { completed }, now);

    const inserted = await deps.db
      .insert(lessonProgress)
      .values({
        crew_member_id: crewMemberId,
        lesson_id: lessonId,
        lesson_type: lessonType,
        started_at: stamps.started_at,
        last_active_at: stamps.last_active_at,
        completed_at: stamps.completed_at,
        payload,
      })
      .onConflictDoUpdate({
        target: [lessonProgress.crew_member_id, lessonProgress.lesson_id],
        set: {
          lesson_type: lessonType,
          started_at: stamps.started_at,
          last_active_at: stamps.last_active_at,
          completed_at: stamps.completed_at,
          payload,
        },
      })
      .returning();

    return c.json({ ok: true, progress: toView(inserted[0]!) }, 200);
  });

  // Import a legacy localStorage snapshot exactly once. INSERT ... ON CONFLICT DO
  // NOTHING is the real idempotency guard; decideMigration additionally
  // short-circuits before touching the DB when a row already exists, so a replay
  // (or a snapshot racing a row created on another device) NEVER overwrites
  // existing progress. Returns whether this call actually inserted.
  app.post('/migrate', async (c) => {
    const crewMemberId = c.get('crewMemberId');

    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return c.json({ ok: false, error: 'bad_request', message: 'Invalid JSON.' }, 400);
    }
    const parsed = MigrateBody.safeParse(raw);
    if (!parsed.success) {
      return c.json(
        {
          ok: false,
          error: 'bad_request',
          message: 'lessonId, lessonType and payload are required.',
        },
        400,
      );
    }
    const { lessonId, lessonType, payload: rawPayload, startedAt: rawStartedAt } = parsed.data;

    if (!isValidLessonPair(lessonId, lessonType)) {
      return c.json(
        {
          ok: false,
          error: 'invalid_lesson',
          message: 'Unknown lesson or mismatched lesson type.',
        },
        422,
      );
    }
    const validation = validatePayload(rawPayload);
    if (!validation.ok) {
      return c.json({ ok: false, error: 'invalid_payload', reasons: validation.reasons }, 422);
    }
    const payload = validation.value;

    let startedAt: Date | null = null;
    if (rawStartedAt !== undefined) {
      const parsedDate = new Date(rawStartedAt);
      if (Number.isNaN(parsedDate.getTime())) {
        return c.json(
          { ok: false, error: 'bad_request', message: 'startedAt must be a valid ISO date.' },
          400,
        );
      }
      startedAt = parsedDate;
    }

    const now = new Date();
    const existing = await lifecycleOf(deps.db, crewMemberId, lessonId);
    const decision = decideMigration(existing, startedAt, now);
    if (!decision.insert) {
      // A row already exists: the legacy snapshot loses, nothing is written.
      return c.json({ ok: true, migrated: false }, 200);
    }

    const inserted = await deps.db
      .insert(lessonProgress)
      .values({
        crew_member_id: crewMemberId,
        lesson_id: lessonId,
        lesson_type: lessonType,
        started_at: decision.stamps.started_at,
        last_active_at: decision.stamps.last_active_at,
        completed_at: decision.stamps.completed_at,
        payload,
      })
      .onConflictDoNothing({
        target: [lessonProgress.crew_member_id, lessonProgress.lesson_id],
      })
      .returning({ lesson_id: lessonProgress.lesson_id });

    return c.json({ ok: true, migrated: inserted.length > 0 }, 200);
  });

  return app;
}

export type LessonProgressApp = ReturnType<typeof createLessonProgressApp>;

/** Fetch a member's full row for one lesson, or null. */
async function findRow(
  db: Database,
  crewMemberId: string,
  lessonId: string,
): Promise<LessonProgress | null> {
  const rows = await db
    .select()
    .from(lessonProgress)
    .where(
      and(eq(lessonProgress.crew_member_id, crewMemberId), eq(lessonProgress.lesson_id, lessonId)),
    )
    .limit(1);
  return rows[0] ?? null;
}

/**
 * Read just the lifecycle slice stampWrite / decideMigration need (started_at +
 * completed_at), or null when no row exists yet (the first write).
 */
async function lifecycleOf(
  db: Database,
  crewMemberId: string,
  lessonId: string,
): Promise<ExistingLifecycle | null> {
  const rows = await db
    .select({
      started_at: lessonProgress.started_at,
      completed_at: lessonProgress.completed_at,
    })
    .from(lessonProgress)
    .where(
      and(eq(lessonProgress.crew_member_id, crewMemberId), eq(lessonProgress.lesson_id, lessonId)),
    )
    .limit(1);
  return rows[0] ?? null;
}
