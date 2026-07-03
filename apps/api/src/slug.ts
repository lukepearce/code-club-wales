import { isOrganiser, validateSlug } from '@codeclub/shared';
import { and, eq, isNotNull, isNull, ne } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import type { Auth } from './auth';
import type { Database } from './db/client';
import { crewMember, user as userTable } from './db/schema';

/**
 * slug — the Personal-site subdomain surface: a Crew member CLAIMS a slug, and
 * the Organiser VERIFIES it before the site is advertised at
 * `<slug>.codeclub.wales`.
 *
 * Two audiences, so two gates in one module:
 *   GET  /                          the signed-in member's own Personal-site state
 *   POST /claim                     the signed-in member claims a slug (while none set)
 *   GET  /verifications/pending     Organiser: claims awaiting Verification
 *   POST /verifications/:userId/verify   Organiser: stamp slug_verified_at
 *   POST /verifications/:userId/reject   Organiser: clear slug + slug_claimed_at
 *
 * The member routes (GET /, POST /claim) are session-gated inline (a session only
 * ever exists for an ADMITTED member, so that IS the gate) and always act on the
 * SESSION's own crew_member — a claim can never be made on another member's
 * behalf. The Verification routes live under /verifications, whose '*' middleware
 * is the same Organiser gate as organiser.ts; mounting them on a distinct
 * sub-path keeps that gate off the member routes.
 *
 * This is VERIFICATION of a Personal site, never approval/moderation, and the
 * actor is always the Organiser. The word "admin" appears nowhere.
 *
 * COMPOSES the shared slug-policy (@codeclub/shared): validateSlug owns
 * normalisation, the DNS-safe format rules, and the reserved denylist. This
 * module owns only the side effects — reading/stamping crew_member rows — and the
 * one rule the pure module cannot know: uniqueness against OTHER members' slugs.
 *
 * Mounted by the main app at /api/slug, so the parent's CORS middleware (/api/*)
 * already applies.
 */

export interface SlugDeps {
  /** Better Auth instance, used to resolve the caller's session from headers. */
  auth: Auth;
  /** The pooled db, for reading/stamping/clearing crew_member slug columns. */
  db: Database;
}

/** The three states of a member's Personal-site slug (mirrors CONTEXT.md). */
export type PersonalSiteStatus = 'unclaimed' | 'awaiting_verification' | 'verified';

/** A member's own Personal-site state, as the account page renders it. */
export interface PersonalSiteView {
  slug: string | null;
  slugClaimedAt: string | null;
  slugVerifiedAt: string | null;
  status: PersonalSiteStatus;
}

/** A pending claim as the Organiser Verification list renders it. */
export interface PendingVerificationView {
  userId: string;
  username: string | null;
  displayUsername: string | null;
  displayName: string;
  slug: string;
  slugClaimedAt: string | null;
}

/** The member's own crew_member slug slice, resolved from the session. */
interface MemberSlugRow {
  id: string;
  slug: string | null;
  slug_claimed_at: Date | null;
  slug_verified_at: Date | null;
}

/** POST /claim body: just the raw slug candidate (slug-policy validates it). */
const ClaimBody = z.object({
  slug: z.string(),
});

function statusOf(row: { slug: string | null; slug_verified_at: Date | null }): PersonalSiteStatus {
  if (row.slug == null) return 'unclaimed';
  return row.slug_verified_at == null ? 'awaiting_verification' : 'verified';
}

export function createSlugApp(deps: SlugDeps): Hono {
  const app = new Hono();

  /** Resolve the caller's own crew_member slug slice, or null when signed out. */
  async function resolveMember(headers: Headers): Promise<MemberSlugRow | null> {
    const authed = await deps.auth.api.getSession({ headers });
    const userId = authed?.user.id;
    if (!userId) return null;
    const rows = await deps.db
      .select({
        id: crewMember.id,
        slug: crewMember.slug,
        slug_claimed_at: crewMember.slug_claimed_at,
        slug_verified_at: crewMember.slug_verified_at,
      })
      .from(crewMember)
      .where(eq(crewMember.user_id, userId))
      .limit(1);
    return rows[0] ?? null;
  }

  // The signed-in member's own Personal-site state (drives the account page).
  app.get('/', async (c) => {
    const member = await resolveMember(c.req.raw.headers);
    if (!member) {
      return c.json(
        { ok: false, error: 'unauthenticated', message: 'Sign in to manage your Personal site.' },
        401,
      );
    }
    const view: PersonalSiteView = {
      slug: member.slug,
      slugClaimedAt: member.slug_claimed_at ? member.slug_claimed_at.toISOString() : null,
      slugVerifiedAt: member.slug_verified_at ? member.slug_verified_at.toISOString() : null,
      status: statusOf(member),
    };
    return c.json({ ok: true, personalSite: view }, 200);
  });

  // Claim a Personal-site slug. Allowed only while the member's slug IS NULL
  // (a second claim is refused). The slug is normalised + validated by the shared
  // slug-policy (format + reserved denylist), then checked for uniqueness against
  // OTHER members' slugs. Reserved and already-taken failures carry DISTINCT error
  // codes. On success it stamps slug + slug_claimed_at (Verification comes later).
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
    await deps.db
      .update(crewMember)
      .set({ slug, slug_claimed_at: now, updated_at: now })
      .where(eq(crewMember.id, member.id));

    return c.json({ ok: true, slug, slugClaimedAt: now.toISOString() }, 200);
  });

  // Organiser-only Verification surface. Mounted under /verifications so its '*'
  // Organiser gate never touches the member routes above.
  app.route('/verifications', createVerificationApp(deps));

  return app;
}

export type SlugApp = ReturnType<typeof createSlugApp>;

/**
 * The Organiser-only Verification sub-app. Same guard as organiser.ts: a valid
 * session whose crew_member carries the Organiser flag; every other caller is
 * refused with 403. There is no admin plugin and no "admin" here.
 */
function createVerificationApp(deps: SlugDeps): Hono {
  const app = new Hono();

  app.use('*', async (c, next) => {
    const authed = await deps.auth.api.getSession({ headers: c.req.raw.headers });
    const userId = authed?.user.id;
    if (userId) {
      const rows = await deps.db
        .select({ is_organiser: crewMember.is_organiser })
        .from(crewMember)
        .where(eq(crewMember.user_id, userId))
        .limit(1);
      const member = rows[0];
      if (member && isOrganiser(member)) {
        await next();
        return;
      }
    }
    return c.json({ ok: false, error: 'forbidden', message: 'Organisers only.' }, 403);
  });

  // Every claimed-but-unverified Personal site, oldest claim first: slug IS NOT
  // NULL AND slug_verified_at IS NULL.
  app.get('/pending', async (c) => {
    const rows = await deps.db
      .select({
        userId: crewMember.user_id,
        username: userTable.username,
        displayUsername: userTable.displayUsername,
        displayName: crewMember.display_name,
        slug: crewMember.slug,
        slugClaimedAt: crewMember.slug_claimed_at,
      })
      .from(crewMember)
      .innerJoin(userTable, eq(userTable.id, crewMember.user_id))
      .where(and(isNotNull(crewMember.slug), isNull(crewMember.slug_verified_at)))
      .orderBy(crewMember.slug_claimed_at);

    const pending: PendingVerificationView[] = rows.map((r) => ({
      userId: r.userId,
      username: r.username,
      displayUsername: r.displayUsername,
      displayName: r.displayName,
      // Non-null by the isNotNull filter above.
      slug: r.slug ?? '',
      slugClaimedAt: r.slugClaimedAt ? r.slugClaimedAt.toISOString() : null,
    }));

    return c.json({ ok: true, pending }, 200);
  });

  // Verify a member's Personal site: stamp slug_verified_at so it is advertised.
  // Idempotent — re-verifying keeps the original timestamp. Refuses a member with
  // no claimed slug (nothing to verify).
  app.post('/:userId/verify', async (c) => {
    const userId = c.req.param('userId');
    const rows = await deps.db
      .select({ slug: crewMember.slug, slug_verified_at: crewMember.slug_verified_at })
      .from(crewMember)
      .where(eq(crewMember.user_id, userId))
      .limit(1);
    const member = rows[0];
    if (!member) {
      return c.json({ ok: false, error: 'not_found', message: 'No such member.' }, 404);
    }
    if (member.slug == null) {
      return c.json(
        { ok: false, error: 'no_slug', message: 'This member has not claimed a Personal site.' },
        409,
      );
    }
    if (member.slug_verified_at == null) {
      const now = new Date();
      await deps.db
        .update(crewMember)
        .set({ slug_verified_at: now, updated_at: now })
        .where(eq(crewMember.user_id, userId));
    }
    return c.json({ ok: true }, 200);
  });

  // Reject a claim: clear slug + slug_claimed_at, freeing the name and returning
  // the member to the unclaimed state so they can claim again. Idempotent.
  app.post('/:userId/reject', async (c) => {
    const userId = c.req.param('userId');
    const rows = await deps.db
      .select({ user_id: crewMember.user_id })
      .from(crewMember)
      .where(eq(crewMember.user_id, userId))
      .limit(1);
    if (!rows[0]) {
      return c.json({ ok: false, error: 'not_found', message: 'No such member.' }, 404);
    }
    const now = new Date();
    await deps.db
      .update(crewMember)
      .set({ slug: null, slug_claimed_at: null, updated_at: now })
      .where(eq(crewMember.user_id, userId));
    return c.json({ ok: true }, 200);
  });

  return app;
}
