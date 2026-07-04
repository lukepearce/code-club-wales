import { validateSlug } from '@codeclub/shared';
import { and, eq, ne } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import type { Auth } from './auth';
import { type Database, isUniqueViolation } from './db/client';
import { crewMember } from './db/schema';

/**
 * slug — the standalone Personal-site name claim:
 *
 *   POST /claim    the signed-in member claims a slug (while none set)
 *
 * Claiming is INSTANT and UNREVIEWED (CONTEXT.md): the shared slug-policy's
 * format rules + reserved denylist are the only checks, and a claim enqueues
 * NOTHING — the Verification queue is fed by pending Revisions at first
 * Publish (site.ts), never by claims. This route is the early "dibs on a
 * name" path from the account page; the publish flow embeds the same claim
 * step for members who build first.
 *
 * The route is session-gated inline (a session only ever exists for an
 * ADMITTED member, so that IS the gate) and always acts on the SESSION's own
 * crew_member — a claim can never be made on another member's behalf. The
 * member's own lifecycle state now lives at GET /api/site, and the Organiser
 * Verification surface at /api/site/verifications.
 *
 * COMPOSES the shared slug-policy (@codeclub/shared): validateSlug owns
 * normalisation, the DNS-safe format rules, and the reserved denylist. This
 * module owns only the side effects — stamping crew_member rows — and the one
 * rule the pure module cannot know: uniqueness against OTHER members' slugs.
 *
 * Mounted by the main app at /api/slug, so the parent's CORS middleware
 * (/api/*) already applies.
 */

export interface SlugDeps {
  /** Better Auth instance, used to resolve the caller's session from headers. */
  auth: Auth;
  /** The pooled db, for reading/stamping crew_member slug columns. */
  db: Database;
}

/** The member's own crew_member slug slice, resolved from the session. */
interface MemberSlugRow {
  id: string;
  slug: string | null;
}

/** POST /claim body: just the raw slug candidate (slug-policy validates it). */
const ClaimBody = z.object({
  slug: z.string(),
});

export function createSlugApp(deps: SlugDeps): Hono {
  const app = new Hono();

  /** Resolve the caller's own crew_member slug slice, or null when signed out. */
  async function resolveMember(headers: Headers): Promise<MemberSlugRow | null> {
    const authed = await deps.auth.api.getSession({ headers });
    const userId = authed?.user.id;
    if (!userId) return null;
    const rows = await deps.db
      .select({ id: crewMember.id, slug: crewMember.slug })
      .from(crewMember)
      .where(eq(crewMember.user_id, userId))
      .limit(1);
    return rows[0] ?? null;
  }

  // Claim a Personal-site slug. Allowed only while the member's slug IS NULL
  // (a second claim is refused — the lifecycle's already_claimed). The slug is
  // normalised + validated by the shared slug-policy (format + reserved
  // denylist), then checked for uniqueness against OTHER members' slugs.
  // Reserved and already-taken failures carry DISTINCT error codes. On success
  // it stamps slug + slug_claimed_at and NOTHING enters any queue.
  app.post('/claim', async (c) => {
    const member = await resolveMember(c.req.raw.headers);
    if (!member) {
      return c.json(
        { ok: false, error: 'unauthenticated', message: 'Sign in to claim a Personal site.' },
        401,
      );
    }
    if (member.slug != null) {
      return c.json(
        {
          ok: false,
          error: 'already_claimed',
          message: 'You have already claimed a Personal site.',
        },
        409,
      );
    }

    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return c.json({ ok: false, error: 'bad_request', message: 'Invalid JSON.' }, 400);
    }
    const parsed = ClaimBody.safeParse(raw);
    if (!parsed.success) {
      return c.json({ ok: false, error: 'bad_request', message: 'slug is required.' }, 400);
    }

    // Reserved is validated by the STATIC denylist here (no extraReserved), so a
    // reserved slug and a taken slug stay distinguishable: taken is the separate
    // DB check below.
    const validation = validateSlug(parsed.data.slug);
    if (!validation.ok) {
      if (validation.errors.includes('reserved')) {
        return c.json(
          {
            ok: false,
            error: 'reserved',
            message: 'That name is reserved. Please choose another.',
            reasons: validation.errors,
          },
          422,
        );
      }
      return c.json({ ok: false, error: 'invalid_slug', reasons: validation.errors }, 422);
    }
    const slug = validation.value;

    // Uniqueness against OTHER members (the rule the pure module cannot know).
    const clash = await deps.db
      .select({ id: crewMember.id })
      .from(crewMember)
      .where(and(eq(crewMember.slug, slug), ne(crewMember.id, member.id)))
      .limit(1);
    if (clash[0]) {
      return c.json(
        {
          ok: false,
          error: 'slug_taken',
          message: 'That Personal-site name is already taken. Please choose another.',
        },
        409,
      );
    }

    const now = new Date();
    try {
      await deps.db
        .update(crewMember)
        .set({ slug, slug_claimed_at: now, updated_at: now })
        .where(eq(crewMember.id, member.id));
    } catch (error) {
      // A concurrent claim beat us between the check above and this write; the
      // slug UNIQUE constraint is the arbiter.
      if (isUniqueViolation(error)) {
        return c.json(
          {
            ok: false,
            error: 'slug_taken',
            message: 'That Personal-site name is already taken. Please choose another.',
          },
          409,
        );
      }
      throw error;
    }

    return c.json({ ok: true, slug, slugClaimedAt: now.toISOString() }, 200);
  });

  return app;
}

export type SlugApp = ReturnType<typeof createSlugApp>;
