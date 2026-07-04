import {
  contentTypeFor,
  decideSiteAction,
  deriveSiteState,
  isOrganiser,
  validatePublish,
  validateSitePath,
  validateSlug,
  type SiteFileKind,
  type SiteState,
} from '@codeclub/shared';
import { and, eq, isNotNull, ne } from 'drizzle-orm';
import { type Context, Hono, type MiddlewareHandler } from 'hono';
import { z } from 'zod';
import type { Auth } from './auth';
import { type Database, isUniqueViolation } from './db/client';
import { crewMember, siteRevision, user as userTable } from './db/schema';
import { createSiteChatApp, type SiteChatConfig, type SiteChatFetch } from './site-chat';
import { createDraftPreviewApp, createRevisionPreviewApp } from './site-preview';
import {
  listDraftFiles,
  listDraftPaths,
  listMemberRevisions,
  publishFeed,
  putDraftFile,
  revisionOwner,
  snapshotDraft,
} from './site-store';

/**
 * site — the Personal-site authoring surface: the signed-in member's Draft
 * and lifecycle, plus the Organiser's Verification queue.
 *
 *   GET  /api/site                          the member's own lifecycle state
 *   POST /api/site/publish                  freeze the Draft into a Revision
 *   GET  /api/site/draft                    the member's own Draft file list
 *   PUT  /api/site/draft/files/:path        create/replace one Draft file
 *   …    /api/site/preview/*                own-Draft sandboxed preview  (site-preview.ts)
 *   …    /api/site/revisions/*              Organiser Revision preview   (site-preview.ts)
 *   …    /api/site/chat*                    the AI chat + prompt coach   (site-chat.ts)
 *   GET  /api/site/verifications/pending    Organiser: pending Revisions
 *   POST /api/site/verifications/:userId/verify   Organiser: live ← pending
 *   POST /api/site/verifications/:userId/reject   Organiser: clear pending only
 *   GET  /api/site/feed                      Organiser: recent Publishes
 *   GET  /api/site/members/:userId/revisions Organiser: a member's history
 *   POST /api/site/members/:userId/rollback  Organiser: live ← an earlier Revision
 *   POST /api/site/members/:userId/unpublish Organiser: trust reset
 *   POST /api/site/members/:userId/release-slug   Organiser: free the name
 *
 * BUILD-FIRST (CONTEXT.md): a Draft exists independently of a slug — any
 * admitted member can build. First Publish requires a name, so the publish
 * route EMBEDS the claim step (body `{ slug }`) when the member is unclaimed,
 * with the exact error contract of the standalone /api/slug/claim. The member
 * routes are session-gated inline (a session only ever exists for an ADMITTED
 * member, so that IS the gate) and always act on the SESSION's own
 * crew_member.
 *
 * The lifecycle is the shared site-lifecycle machine: publish from building
 * freezes the Draft as the PENDING Revision and enters the Organiser's
 * Verification queue; publish while live re-points the live Revision
 * instantly. Verification reviews the frozen pending Revision (via the
 * Revision preview), never the Draft: verify moves it live and stamps
 * slug_verified_at ("live and advertised"); reject clears the pending pointer
 * ONLY — the member keeps name and Draft and returns to the editor. The
 * queue is fed by pending Revisions alone; claiming a slug enqueues nothing.
 *
 * Once instant publishing exists the Organiser's safety net is visibility +
 * surgical response, all through the same lifecycle machine: the publish FEED
 * (recent Publishes, image-added entries flagged), ROLLBACK (re-point live at
 * an earlier Revision — the member's Draft is untouched), UNPUBLISH as trust
 * reset (off the air AND slug_verified_at cleared, so the next Publish
 * re-enters Verification), and the rare RELEASE-SLUG (frees a rude or
 * squatted name; the Draft is kept and the static denylist is untouched —
 * distinct from reject, which keeps the name).
 *
 * Every write goes through the store's gates (putDraftFile's file policy,
 * snapshotDraft's publish policy) — the routes only translate refusal codes
 * into the house 422 shape.
 *
 * Mounted by the main app at /api/site, so the parent's CORS middleware
 * (/api/*) already applies.
 */

export interface SiteDeps {
  /** Better Auth instance, used to resolve the caller's session from headers. */
  auth: Auth;
  /** The pooled db — all site reads/writes go through site-store. */
  db: Database;
  /** HMAC secret for the sandboxed preview's URL tokens (site-preview.ts). */
  previewTokenSecret: string;
  /** The AI site-chat engine: provider/budget config + the injected fetch seam. */
  chat: { config: SiteChatConfig; fetch: SiteChatFetch };
}

/** A Draft file as the My Site page renders it. */
export interface DraftFileView {
  path: string;
  bytes: number;
  contentType: string;
  kind: SiteFileKind;
  /** UTF-8 contents — text files only (images are bytes, previewed by URL). */
  content?: string;
}

/** The member's own lifecycle state, as My Site and the account page render it. */
export interface SiteView {
  status: SiteState;
  slug: string | null;
  slugClaimedAt: string | null;
  slugVerifiedAt: string | null;
  /** Whether the Draft passes the publish policy (has files + an index.html). */
  publishable: boolean;
  pendingRevisionId: string | null;
  liveRevisionId: string | null;
}

/** A pending Revision as the Organiser Verification queue renders it. */
export interface PendingSiteVerificationView {
  userId: string;
  username: string | null;
  displayUsername: string | null;
  displayName: string;
  slug: string;
  /** The frozen Revision under review — drives the Organiser's preview iframe. */
  revisionId: string;
  /** When the member hit Publish (the pending Revision's creation instant). */
  publishRequestedAt: string;
}

/** One Publish as the Organiser's feed renders it, newest first. */
export interface PublishFeedEntry {
  revisionId: string;
  userId: string;
  /** displayUsername ?? username ?? displayName — one label, resolved here. */
  memberLabel: string;
  /** The member's CURRENT name — null after a release (the feed is history). */
  slug: string | null;
  publishedAt: string;
  /** Image paths this Revision added over the member's previous one. */
  imagesAdded: number;
  isLive: boolean;
  isPending: boolean;
}

/** One Revision in a member's history, as the Organiser's rollback picker renders it. */
export interface MemberRevisionView {
  revisionId: string;
  createdAt: string;
  fileCount: number;
  isLive: boolean;
  isPending: boolean;
}

/** How many recent Publishes the Organiser's feed returns. */
const PUBLISH_FEED_LIMIT = 50;

/** The member's own crew_member lifecycle slice, resolved from the session. */
interface MemberSiteRow {
  id: string;
  slug: string | null;
  slug_claimed_at: Date | null;
  slug_verified_at: Date | null;
  pending_revision_id: string | null;
  live_revision_id: string | null;
}

/** PUT body for a TEXT file: the whole new contents (full-file replace). */
const PutTextBody = z.object({
  content: z.string(),
});

/** POST /publish body: the slug candidate for the embedded claim (unclaimed only). */
const PublishBody = z.object({
  slug: z.string().optional(),
});

export function createSiteApp(deps: SiteDeps): Hono {
  const app = new Hono();

  /** Resolve the caller's own crew_member id, or null when signed out. */
  async function resolveMemberId(headers: Headers): Promise<string | null> {
    return (await resolveMemberSite(headers))?.id ?? null;
  }

  /** Resolve the caller's own crew_member lifecycle slice, or null when signed out. */
  async function resolveMemberSite(headers: Headers): Promise<MemberSiteRow | null> {
    const authed = await deps.auth.api.getSession({ headers });
    const userId = authed?.user.id;
    if (!userId) return null;
    const rows = await deps.db
      .select({
        id: crewMember.id,
        slug: crewMember.slug,
        slug_claimed_at: crewMember.slug_claimed_at,
        slug_verified_at: crewMember.slug_verified_at,
        pending_revision_id: crewMember.pending_revision_id,
        live_revision_id: crewMember.live_revision_id,
      })
      .from(crewMember)
      .where(eq(crewMember.user_id, userId))
      .limit(1);
    return rows[0] ?? null;
  }

  // The member's own lifecycle state — status is derived by the shared
  // machine from slug + pointers (never from slug_verified_at, so pre-rewire
  // rows with an orphaned verified stamp read as building), and publishable
  // reflects the shared publish policy against the current Draft.
  app.get('/', async (c) => {
    const member = await resolveMemberSite(c.req.raw.headers);
    if (!member) {
      return c.json(
        { ok: false, error: 'unauthenticated', message: 'Sign in to see your Personal site.' },
        401,
      );
    }

    const paths = await listDraftPaths(deps.db, member.id);
    const view: SiteView = {
      status: deriveSiteState(member),
      slug: member.slug,
      slugClaimedAt: member.slug_claimed_at ? member.slug_claimed_at.toISOString() : null,
      slugVerifiedAt: member.slug_verified_at ? member.slug_verified_at.toISOString() : null,
      publishable: validatePublish(paths).ok,
      pendingRevisionId: member.pending_revision_id,
      liveRevisionId: member.live_revision_id,
    };
    return c.json({ ok: true, site: view }, 200);
  });

  // Publish: freeze the Draft into an immutable Revision and let the shared
  // lifecycle machine say where it points — building enters Verification
  // (pending), live re-points instantly. When the member has no slug the
  // claim step is EMBEDDED here: body `{ slug }` runs the same slug-policy +
  // uniqueness checks as /api/slug/claim, with the same distinct error codes
  // (invalid_slug / reserved / slug_taken), then the publish proceeds.
  app.post('/publish', async (c) => {
    const member = await resolveMemberSite(c.req.raw.headers);
    if (!member) {
      return c.json(
        { ok: false, error: 'unauthenticated', message: 'Sign in to publish your site.' },
        401,
      );
    }

    // An empty body means "publish as I am" — only the embedded claim needs
    // a payload, so JSON is parsed leniently when absent.
    const text = await c.req.text();
    let raw: unknown = {};
    if (text.trim() !== '') {
      try {
        raw = JSON.parse(text);
      } catch {
        return c.json({ ok: false, error: 'bad_request', message: 'Invalid JSON.' }, 400);
      }
    }
    const parsed = PublishBody.safeParse(raw);
    if (!parsed.success) {
      return c.json({ ok: false, error: 'bad_request', message: 'slug must be a string.' }, 400);
    }

    // Publish-readiness FIRST, so a doomed publish never claims a name as a
    // side effect. snapshotDraft re-checks inside its transaction — this
    // pre-check just orders the refusals.
    const paths = await listDraftPaths(deps.db, member.id);
    const publishable = validatePublish(paths);
    if (!publishable.ok) {
      return c.json({ ok: false, error: 'not_publishable', reasons: publishable.errors }, 422);
    }

    // The embedded claim step (lifecycle: claim is only allowed while
    // unclaimed, and publish from unclaimed is refused with slug_required).
    if (member.slug == null) {
      const candidate = parsed.data.slug;
      if (candidate == null || candidate.trim() === '') {
        return c.json(
          {
            ok: false,
            error: 'slug_required',
            message: 'Claim a name for your Personal site to publish it.',
          },
          422,
        );
      }

      // Reserved is validated by the STATIC denylist here (no extraReserved),
      // so a reserved slug and a taken slug stay distinguishable — the exact
      // /api/slug/claim contract.
      const validation = validateSlug(candidate);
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

      const clash = await deps.db
        .select({ id: crewMember.id })
        .from(crewMember)
        .where(and(eq(crewMember.slug, validation.value), ne(crewMember.id, member.id)))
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
          .set({ slug: validation.value, slug_claimed_at: now, updated_at: now })
          .where(eq(crewMember.id, member.id));
      } catch (error) {
        // A concurrent claim beat us between the check above and this write;
        // the slug UNIQUE constraint is the arbiter.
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
      member.slug = validation.value;
    }

    const decision = decideSiteAction(deriveSiteState(member), 'publish');
    if (!decision.allowed) {
      // Unreachable after the claim step above; kept so a lifecycle change
      // fails closed with its machine-readable reason.
      return c.json({ ok: false, error: decision.reason }, 422);
    }

    const snapshot = await snapshotDraft(
      deps.db,
      member.id,
      decision.next === 'live' ? 'live' : 'pending',
    );
    if (!snapshot.ok) {
      return c.json({ ok: false, error: 'not_publishable', reasons: snapshot.errors }, 422);
    }

    return c.json(
      { ok: true, status: decision.next, revisionId: snapshot.revisionId, slug: member.slug },
      200,
    );
  });

  // The member's own Draft, as a file list. Text files carry their contents
  // (the read-only code view renders them); images are listed by name/size
  // only and viewed through the preview URL.
  app.get('/draft', async (c) => {
    const memberId = await resolveMemberId(c.req.raw.headers);
    if (!memberId) {
      return c.json(
        { ok: false, error: 'unauthenticated', message: 'Sign in to see your Draft.' },
        401,
      );
    }

    const rows = await listDraftFiles(deps.db, memberId);
    const files: DraftFileView[] = rows.map((row) => {
      // Stored paths are canonical and policy-valid, so both derivations hold;
      // fall back closed (opaque bytes) if a policy drift ever breaks that.
      const validated = validateSitePath(row.path);
      const kind: SiteFileKind = validated.ok ? validated.kind : 'image';
      const view: DraftFileView = {
        path: row.path,
        bytes: row.content.byteLength,
        contentType: contentTypeFor(row.path) ?? 'application/octet-stream',
        kind,
      };
      if (kind === 'text') {
        view.content = row.content.toString('utf8');
      }
      return view;
    });

    return c.json({ ok: true, files }, 200);
  });

  // Create or replace one Draft file. The file's kind picks the body contract;
  // the store's policy gate has the final say on every write. A policy refusal
  // is a 422 carrying the machine-readable reason codes.
  app.put('/draft/files/:path', async (c) => {
    const memberId = await resolveMemberId(c.req.raw.headers);
    if (!memberId) {
      return c.json(
        { ok: false, error: 'unauthenticated', message: 'Sign in to edit your Draft.' },
        401,
      );
    }

    const rawPath = c.req.param('path');
    const validated = validateSitePath(rawPath);
    if (!validated.ok) {
      return c.json({ ok: false, error: 'invalid_file', reasons: validated.errors }, 422);
    }

    let content: Buffer;
    if (validated.kind === 'text') {
      let raw: unknown;
      try {
        raw = await c.req.json();
      } catch {
        return c.json({ ok: false, error: 'bad_request', message: 'Invalid JSON.' }, 400);
      }
      const parsed = PutTextBody.safeParse(raw);
      if (!parsed.success) {
        return c.json({ ok: false, error: 'bad_request', message: 'content is required.' }, 400);
      }
      content = Buffer.from(parsed.data.content, 'utf8');
    } else {
      content = Buffer.from(await c.req.arrayBuffer());
    }

    const result = await putDraftFile(deps.db, memberId, rawPath, content);
    if (!result.ok) {
      return c.json({ ok: false, error: 'invalid_file', reasons: result.errors }, 422);
    }

    return c.json(
      {
        ok: true,
        path: result.path,
        bytes: content.byteLength,
        contentType: contentTypeFor(result.path),
        kind: result.kind,
      },
      200,
    );
  });

  // The sandboxed preview surface — two token MINT gates (session for the
  // member's own Draft, Organiser for Revisions) over one token-gated serving
  // mechanism, each inside its own sub-app so no gate leaks onto the routes
  // above. The file routes themselves are cookie-free by design: the sandbox's
  // opaque origin sends no SameSite cookies (see site-preview.ts).
  const previewDeps = {
    auth: deps.auth,
    db: deps.db,
    previewTokenSecret: deps.previewTokenSecret,
  };
  app.route('/preview', createDraftPreviewApp(previewDeps));
  app.route('/revisions', createRevisionPreviewApp(previewDeps));

  // The Organiser-only Verification queue, fed by pending Revisions. Mounted
  // under /verifications so its '*' Organiser gate never touches the member
  // routes above.
  app.route('/verifications', createSiteVerificationApp(deps));

  // The Organiser's post-verification safety net: the publish feed and the
  // per-member controls (rollback / unpublish / release-slug). Each sub-app
  // carries its own '*' Organiser gate under its own prefix, like
  // /verifications, so no gate ever leaks onto the member routes.
  app.route('/feed', createSitePublishFeedApp(deps));
  app.route('/members', createSiteMemberControlsApp(deps));

  // The AI chat that edits the Draft + the prompt coach. Session-gated inside
  // the sub-app; every model edit re-enters putDraftFile's policy gate, so
  // chat can never write what a member couldn't.
  app.route(
    '/chat',
    createSiteChatApp({
      auth: deps.auth,
      db: deps.db,
      config: deps.chat.config,
      fetch: deps.chat.fetch,
    }),
  );

  return app;
}

export type SiteApp = ReturnType<typeof createSiteApp>;

/**
 * The Organiser gate every Organiser-facing site sub-app mounts on '*'. Same
 * guard as organiser.ts: a valid session whose crew_member carries the
 * Organiser flag; every other caller — anonymous or member — is refused with
 * 403 (never a 401 that would confirm the surface exists to probe).
 */
function organiserGate(deps: Pick<SiteDeps, 'auth' | 'db'>): MiddlewareHandler {
  return async (c, next) => {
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
  };
}

/** A member's lifecycle slice by Better Auth user id (the Organiser route param). */
async function memberLifecycleByUserId(db: Database, userId: string) {
  const rows = await db
    .select({
      id: crewMember.id,
      slug: crewMember.slug,
      pending_revision_id: crewMember.pending_revision_id,
      live_revision_id: crewMember.live_revision_id,
    })
    .from(crewMember)
    .where(eq(crewMember.user_id, userId))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * The Organiser-only Verification sub-app. This is VERIFICATION of a Personal
 * site — the Organiser reviews the frozen PENDING Revision (name and content
 * together, in the sandboxed Revision preview), never the live Draft.
 */
function createSiteVerificationApp(deps: SiteDeps): Hono {
  const app = new Hono();

  app.use('*', organiserGate(deps));

  /** A member's lifecycle slice by Better Auth user id (the route param). */
  function memberByUserId(userId: string) {
    return memberLifecycleByUserId(deps.db, userId);
  }

  // Every member with a Revision awaiting Verification, oldest Publish first.
  // Fed by the pending pointer ONLY — a claimed slug with no Publish is the
  // member still building, and never appears here.
  app.get('/pending', async (c) => {
    const rows = await deps.db
      .select({
        userId: crewMember.user_id,
        username: userTable.username,
        displayUsername: userTable.displayUsername,
        displayName: crewMember.display_name,
        slug: crewMember.slug,
        revisionId: crewMember.pending_revision_id,
        publishRequestedAt: siteRevision.created_at,
      })
      .from(crewMember)
      .innerJoin(userTable, eq(userTable.id, crewMember.user_id))
      .innerJoin(siteRevision, eq(siteRevision.id, crewMember.pending_revision_id))
      .where(isNotNull(crewMember.pending_revision_id))
      .orderBy(siteRevision.created_at);

    const pending: PendingSiteVerificationView[] = rows.map((r) => ({
      userId: r.userId,
      username: r.username,
      displayUsername: r.displayUsername,
      displayName: r.displayName,
      // Non-null in every awaiting_verification row (publish requires a slug).
      slug: r.slug ?? '',
      // Non-null by the inner join on the pending pointer.
      revisionId: r.revisionId ?? '',
      publishRequestedAt: r.publishRequestedAt.toISOString(),
    }));

    return c.json({ ok: true, pending }, 200);
  });

  // Verify: the pending Revision goes live — live ← pending, pending cleared,
  // slug_verified_at stamped ("live and advertised", the serving invariant's
  // partner). Refused with the machine's reason when nothing is pending.
  app.post('/:userId/verify', async (c) => {
    const member = await memberByUserId(c.req.param('userId'));
    if (!member) {
      return c.json({ ok: false, error: 'not_found', message: 'No such member.' }, 404);
    }
    const decision = decideSiteAction(deriveSiteState(member), 'verify');
    if (!decision.allowed) {
      return c.json(
        {
          ok: false,
          error: decision.reason,
          message: 'This member has nothing awaiting Verification.',
        },
        409,
      );
    }

    const now = new Date();
    await deps.db
      .update(crewMember)
      .set({
        live_revision_id: member.pending_revision_id,
        pending_revision_id: null,
        slug_verified_at: now,
        updated_at: now,
      })
      .where(eq(crewMember.id, member.id));
    return c.json({ ok: true }, 200);
  });

  // Reject: refuse the CONTENT, keep the name — clear the pending pointer
  // ONLY. The slug, the claimed stamp, and the whole Draft survive, so the
  // member returns to the editor exactly where they left off (building).
  app.post('/:userId/reject', async (c) => {
    const member = await memberByUserId(c.req.param('userId'));
    if (!member) {
      return c.json({ ok: false, error: 'not_found', message: 'No such member.' }, 404);
    }
    const decision = decideSiteAction(deriveSiteState(member), 'reject');
    if (!decision.allowed) {
      return c.json(
        {
          ok: false,
          error: decision.reason,
          message: 'This member has nothing awaiting Verification.',
        },
        409,
      );
    }

    await deps.db
      .update(crewMember)
      .set({ pending_revision_id: null, updated_at: new Date() })
      .where(eq(crewMember.id, member.id));
    return c.json({ ok: true }, 200);
  });

  return app;
}

/**
 * The Organiser's publish feed: recent Publishes across every member, newest
 * first, with a live link and the "+N images" attention flag (images arrive
 * by upload and are the riskiest class of change — the diff against the
 * member's previous Revision points the Organiser's eye at them). Revisions
 * are immutable, so the feed is also the audit trail: entries survive
 * rollbacks, unpublishes, and released names.
 */
function createSitePublishFeedApp(deps: SiteDeps): Hono {
  const app = new Hono();

  app.use('*', organiserGate(deps));

  app.get('/', async (c) => {
    const rows = await publishFeed(deps.db, PUBLISH_FEED_LIMIT);
    const feed: PublishFeedEntry[] = rows.map((r) => ({
      revisionId: r.revisionId,
      userId: r.userId,
      memberLabel: r.displayUsername ?? r.username ?? r.displayName,
      slug: r.slug,
      publishedAt: r.publishedAt.toISOString(),
      imagesAdded: r.imagesAdded,
      isLive: r.isLive,
      isPending: r.isPending,
    }));
    return c.json({ ok: true, feed }, 200);
  });

  return app;
}

/** Shape of a Postgres uuid — checked before querying so a malformed Revision
 * id in a rollback body reads as not-found rather than a database cast error. */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** POST /members/:userId/rollback body: which of the member's Revisions goes live. */
const RollbackBody = z.object({
  revisionId: z.string(),
});

/**
 * The Organiser's per-member post-verification controls, all decided by the
 * shared lifecycle machine (409 + the machine's reason when a state refuses):
 *
 *   rollback      live ← an earlier Revision of the member's OWN history.
 *                 The Draft is untouched; no-cache serving means visitors see
 *                 the old content on the very next request.
 *   unpublish     the trust reset: the site comes off the air (placeholder
 *                 served) AND slug_verified_at is cleared, so the member's
 *                 next Publish re-enters Verification. The name and the whole
 *                 Draft are kept — the stamp keeps its exact meaning ("live
 *                 and advertised") and the public Crew list stays correct
 *                 with no extra flag.
 *   release-slug  the rare action that frees a rude or squatted name: slug,
 *                 claimed/verified stamps, and both Revision pointers are all
 *                 cleared (back to unclaimed). The Draft is kept, and the
 *                 static reserved denylist is untouched — anyone may claim
 *                 the freed name. Distinct from reject, which keeps the name.
 */
function createSiteMemberControlsApp(deps: SiteDeps): Hono {
  const app = new Hono();

  app.use('*', organiserGate(deps));

  const noSuchMember = (c: Context) =>
    c.json({ ok: false, error: 'not_found', message: 'No such member.' }, 404);

  // The member's whole Revision history, newest first — the rollback picker.
  app.get('/:userId/revisions', async (c) => {
    const member = await memberLifecycleByUserId(deps.db, c.req.param('userId'));
    if (!member) return noSuchMember(c);

    const rows = await listMemberRevisions(deps.db, member.id);
    const revisions: MemberRevisionView[] = rows.map((r) => ({
      revisionId: r.id,
      createdAt: r.created_at.toISOString(),
      fileCount: r.fileCount,
      isLive: r.id === member.live_revision_id,
      isPending: r.id === member.pending_revision_id,
    }));
    return c.json({ ok: true, revisions }, 200);
  });

  // Rollback: re-point live at an earlier Revision. Only meaningful while
  // live (409 not_live otherwise), and only within the member's OWN history —
  // a Revision id that is malformed, unknown, or another member's all read as
  // the same 404, so the route never confirms foreign Revision ids exist.
  app.post('/:userId/rollback', async (c) => {
    const member = await memberLifecycleByUserId(deps.db, c.req.param('userId'));
    if (!member) return noSuchMember(c);

    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return c.json({ ok: false, error: 'bad_request', message: 'Invalid JSON.' }, 400);
    }
    const parsed = RollbackBody.safeParse(raw);
    if (!parsed.success) {
      return c.json({ ok: false, error: 'bad_request', message: 'revisionId is required.' }, 400);
    }

    const decision = decideSiteAction(deriveSiteState(member), 'rollback');
    if (!decision.allowed) {
      return c.json(
        { ok: false, error: decision.reason, message: 'This member has no live site.' },
        409,
      );
    }

    const revisionId = parsed.data.revisionId;
    const owner = UUID_PATTERN.test(revisionId) ? await revisionOwner(deps.db, revisionId) : null;
    if (owner !== member.id) {
      return c.json(
        { ok: false, error: 'not_found', message: 'No such Revision for this member.' },
        404,
      );
    }

    await deps.db
      .update(crewMember)
      .set({ live_revision_id: revisionId, updated_at: new Date() })
      .where(eq(crewMember.id, member.id));
    return c.json({ ok: true }, 200);
  });

  // Unpublish: the trust reset. Off the air AND the verified stamp cleared —
  // the next Publish re-enters Verification. Name and Draft are kept.
  app.post('/:userId/unpublish', async (c) => {
    const member = await memberLifecycleByUserId(deps.db, c.req.param('userId'));
    if (!member) return noSuchMember(c);

    const decision = decideSiteAction(deriveSiteState(member), 'unpublish');
    if (!decision.allowed) {
      return c.json(
        { ok: false, error: decision.reason, message: 'This member has no live site.' },
        409,
      );
    }

    await deps.db
      .update(crewMember)
      .set({ live_revision_id: null, slug_verified_at: null, updated_at: new Date() })
      .where(eq(crewMember.id, member.id));
    return c.json({ ok: true }, 200);
  });

  // Release-slug: free the name, keep the Draft. Everything the claim and the
  // lifecycle ever stamped is cleared; the subdomain falls back to the neutral
  // placeholder and the freed name becomes claimable by anyone.
  app.post('/:userId/release-slug', async (c) => {
    const member = await memberLifecycleByUserId(deps.db, c.req.param('userId'));
    if (!member) return noSuchMember(c);

    const decision = decideSiteAction(deriveSiteState(member), 'release_slug');
    if (!decision.allowed) {
      return c.json(
        { ok: false, error: decision.reason, message: 'This member has no name to release.' },
        409,
      );
    }

    await deps.db
      .update(crewMember)
      .set({
        slug: null,
        slug_claimed_at: null,
        slug_verified_at: null,
        pending_revision_id: null,
        live_revision_id: null,
        updated_at: new Date(),
      })
      .where(eq(crewMember.id, member.id));
    return c.json({ ok: true }, 200);
  });

  return app;
}
