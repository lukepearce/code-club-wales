import { type Context, Hono } from 'hono';
import { cors } from 'hono/cors';
import { z } from 'zod';
import type { SetEmailInput, SetEmailResult } from './account';
import { type Auth, CLIENT_IP_HEADER } from './auth';
import type { Database } from './db/client';
import type { CompleteGoogleJoinInput, CompleteGoogleJoinResult } from './google';
import { createGrillApp, type GrillConfig, type GrillFetch } from './grill';
import type { JoinInput, JoinResult } from './join';
import { createLessonProgressApp } from './lesson-progress';
import { createOrganiserApp } from './organiser';
import type { ResetInput, ResetResult } from './reset';
import { createSiteApp } from './site';
import type { SiteChatConfig, SiteChatFetch } from './site-chat';
import { createSiteServingMiddleware } from './site-serving';
import { listLiveCrew } from './site-store';
import { createSlugApp } from './slug';

export interface AppConfig {
  auth: Auth;
  /** The pooled db. Used by the Organiser routes to read/gate crew_member rows. */
  db: Database;
  /** Allowed browser origins (the SPA). Echoed back for credentialed CORS. */
  trustedOrigins: string[];
  /** HMAC secret for the sandboxed preview's URL tokens (site-preview.ts). */
  previewTokenSecret: string;
  /** The join coordinator, bound to the db + auth factory by the caller. */
  joinCrew: (input: JoinInput) => Promise<JoinResult>;
  /** The password-reset coordinator, bound to the db + auth factory by the caller. */
  resetPassword: (input: ResetInput) => Promise<ResetResult>;
  /** The Google pick-a-username completion coordinator, bound by the caller. */
  completeGoogleJoin: (input: CompleteGoogleJoinInput) => Promise<CompleteGoogleJoinResult>;
  /** The signed-in "set my email" coordinator, bound to the db + auth by the caller. */
  setEmail: (input: SetEmailInput) => Promise<SetEmailResult>;
  /** The AI-coach proxy: provider config + the injected upstream fetch seam. */
  grill: { config: GrillConfig; fetch: GrillFetch };
  /** The AI site-chat engine: provider/budget config + its own fetch seam. */
  siteChat: { config: SiteChatConfig; fetch: SiteChatFetch };
}

const JoinBody = z.object({
  username: z.string(),
  password: z.string(),
  email: z.string().optional(),
  // The Turnstile widget's token. Optional at the schema level so a missing
  // token reaches the coordinator's bot gate (which rejects it) rather than
  // failing as a generic bad request — keeping ALL Turnstile policy in one place.
  turnstileToken: z.string().optional(),
});

const ResetBody = z.object({
  username: z.string(),
  newPassword: z.string(),
});

const GoogleCompleteBody = z.object({
  userId: z.string(),
  username: z.string(),
});

const EmailBody = z.object({
  // Structure only: the coordinator owns the semantic email policy (shape,
  // synthetic-domain rejection, uniqueness), keeping it in one place.
  email: z.string(),
});

/**
 * The client IP as Railway's edge reports it: the LEFTMOST hop of
 * `x-forwarded-for`. Railway controls that header (its published rule: "take
 * the first IP — it works consistently across both routing paths") and
 * appends its own hop IPs after the client's, so the first entry is the one
 * to trust. Absent in local/test requests. When Cloudflare fronts the API
 * (orange-cloud, a planned infra step), prefer `cf-connecting-ip` here —
 * behind Cloudflare the leftmost x-forwarded-for hop becomes Cloudflare's
 * edge, not the client.
 */
function forwardedClientIp(c: Context): string | undefined {
  const forwarded = c.req.header('x-forwarded-for');
  const first = forwarded?.split(',')[0]?.trim();
  return first || undefined;
}

/**
 * Best-effort client IP for Cloudflare's optional `remoteip`. Prefer
 * `cf-connecting-ip` (set by Cloudflare), else the first hop of
 * `x-forwarded-for`. Absent in local/test requests — the verifier omits
 * remoteip when this is undefined.
 */
function clientIp(c: Context): string | undefined {
  return c.req.header('cf-connecting-ip') || forwardedClientIp(c);
}

/**
 * Build the Hono app: CORS for the SPA, a health probe, the public join
 * endpoint, and the Better Auth handler mounted at /api/auth/*. Pure function of
 * its config so tests can mount it against an ephemeral auth/db.
 */
export function createApp(config: AppConfig) {
  // Non-strict: '/x' and '/x/' match the same route. The sandboxed site
  // preview depends on this — its iframe loads the DIRECTORY form
  // (/api/site/preview/) so relative links inside a member's HTML resolve to
  // sibling preview URLs, and a sub-app's own strict setting is lost when its
  // routes merge into this app via app.route().
  const app = new Hono({ strict: false });

  // Personal-site wildcard serving. Mounted FIRST — before CORS and every API
  // route — so a request whose Host is an unknown `<label>.codeclub.wales`
  // subdomain is answered entirely here (live Revision file, or the neutral
  // placeholder) and can never fall through to the API surface. Explicit hosts
  // (the apex, www, my, api) and non-codeclub hosts (localhost, Railway
  // internal) pass straight through.
  app.use('*', createSiteServingMiddleware({ db: config.db }));

  app.use(
    '/api/*',
    cors({
      origin: config.trustedOrigins,
      credentials: true,
      allowHeaders: ['Content-Type', 'Authorization'],
      // PUT is added for the lesson-progress full-payload-replace save.
      allowMethods: ['GET', 'POST', 'PUT', 'OPTIONS'],
    }),
  );

  app.get('/health', (c) => c.json({ status: 'ok' }, 200));

  // Public Crew list: the members whose Personal site is live AND advertised
  // (slug_verified_at + live_revision_id — the store checks both). This is the
  // landing page's FUTURE data source; the static site (apps/web) is not wired
  // to it in this PRD. Display name + slug only — nothing else about a member
  // is ever public, and nothing not-live is ever advertised.
  app.get('/api/crew', async (c) => {
    const crew = await listLiveCrew(config.db);
    return c.json({ ok: true, crew }, 200);
  });

  // Public "request an account" endpoint. Inert by design: it creates a PENDING
  // crew_member and never mints a session (the Organiser admits later).
  app.post('/api/join', async (c) => {
    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return c.json({ ok: false, error: 'bad_request', message: 'Invalid JSON.' }, 400);
    }
    const parsed = JoinBody.safeParse(raw);
    if (!parsed.success) {
      return c.json(
        { ok: false, error: 'bad_request', message: 'username and password are required.' },
        400,
      );
    }

    const result = await config.joinCrew({
      username: parsed.data.username,
      password: parsed.data.password,
      email: parsed.data.email,
      // A missing token becomes '' so the coordinator's bot gate rejects it.
      turnstileToken: parsed.data.turnstileToken ?? '',
      ip: clientIp(c),
    });
    if (result.ok) {
      return c.json({ ok: true, username: result.username }, 201);
    }
    switch (result.error) {
      case 'turnstile_failed':
        return c.json(
          {
            ok: false,
            error: result.error,
            message: 'Bot check failed. Please complete the challenge and try again.',
          },
          403,
        );
      case 'invalid_username':
        return c.json({ ok: false, error: result.error, reasons: result.reasons }, 422);
      case 'weak_password':
        return c.json({ ok: false, error: result.error, message: result.message }, 422);
      case 'username_taken':
        return c.json(
          {
            ok: false,
            error: result.error,
            message: 'That username is already taken. Please choose another.',
          },
          409,
        );
      case 'email_taken':
        return c.json(
          { ok: false, error: result.error, message: 'That email is already registered.' },
          409,
        );
      default:
        return c.json({ ok: false, error: 'unknown', message: result.message }, 500);
    }
  });

  // Public, email-free password reset. A SIGNED-OUT member sets their OWN new
  // password, keyed by username. Authorised only while the Organiser-opened
  // window is open (the coordinator enforces it); outside a window we answer 403
  // with an "ask the Organiser" message. The Organiser never sees this password.
  app.post('/api/reset', async (c) => {
    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return c.json({ ok: false, error: 'bad_request', message: 'Invalid JSON.' }, 400);
    }
    const parsed = ResetBody.safeParse(raw);
    if (!parsed.success) {
      return c.json(
        { ok: false, error: 'bad_request', message: 'username and newPassword are required.' },
        400,
      );
    }

    const result = await config.resetPassword({
      username: parsed.data.username,
      newPassword: parsed.data.newPassword,
    });
    if (result.ok) {
      return c.json({ ok: true }, 200);
    }
    switch (result.error) {
      case 'window_closed':
        return c.json(
          {
            ok: false,
            error: result.error,
            message:
              'This reset link is not open. Ask the Organiser to allow a reset, then try again within 5 minutes.',
          },
          403,
        );
      case 'weak_password':
        return c.json({ ok: false, error: result.error, message: result.message }, 422);
      default:
        return c.json({ ok: false, error: 'unknown', message: result.message }, 500);
    }
  });

  // Public "complete a Google join" endpoint: the pick-a-username step for an
  // unknown Google identity. After Google auth the person is a PENDING crew_member
  // with no username (the account-create hook minted the row; the gate refused a
  // session); here they claim a username and stay pending until Admission. Public
  // because there is no session yet — eligibility (a Google account with no
  // username) is the authorisation, enforced by the coordinator.
  app.post('/api/google/complete', async (c) => {
    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return c.json({ ok: false, error: 'bad_request', message: 'Invalid JSON.' }, 400);
    }
    const parsed = GoogleCompleteBody.safeParse(raw);
    if (!parsed.success) {
      return c.json(
        { ok: false, error: 'bad_request', message: 'userId and username are required.' },
        400,
      );
    }

    const result = await config.completeGoogleJoin({
      userId: parsed.data.userId,
      username: parsed.data.username,
    });
    if (result.ok) {
      return c.json({ ok: true, username: result.username, admitted: result.admitted }, 200);
    }
    switch (result.error) {
      case 'invalid_username':
        return c.json({ ok: false, error: result.error, reasons: result.reasons }, 422);
      case 'username_taken':
        return c.json(
          {
            ok: false,
            error: result.error,
            message: 'That username is already taken. Please choose another.',
          },
          409,
        );
      case 'not_eligible':
        return c.json(
          {
            ok: false,
            error: result.error,
            message: 'This Google sign-in cannot be completed.',
          },
          403,
        );
      default:
        return c.json({ ok: false, error: 'unknown', message: result.message }, 500);
    }
  });

  // Signed-in account settings: set/replace the contact email with NO
  // verification. Auth-gated — the SESSION's user id is the only id trusted, so
  // a member can only change their own email (never another's). Linking Google
  // is handled natively by Better Auth at /api/auth/link-social (see the SPA's
  // linkGoogle), so email is the only custom account-settings route.
  app.post('/api/account/email', async (c) => {
    const authed = await config.auth.api.getSession({ headers: c.req.raw.headers });
    const userId = authed?.user.id;
    if (!userId) {
      return c.json(
        { ok: false, error: 'unauthenticated', message: 'Sign in to change your email.' },
        401,
      );
    }

    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return c.json({ ok: false, error: 'bad_request', message: 'Invalid JSON.' }, 400);
    }
    const parsed = EmailBody.safeParse(raw);
    if (!parsed.success) {
      return c.json({ ok: false, error: 'bad_request', message: 'email is required.' }, 400);
    }

    const result = await config.setEmail({ userId, email: parsed.data.email });
    if (result.ok) {
      return c.json({ ok: true, email: result.email }, 200);
    }
    switch (result.error) {
      case 'invalid_email':
        return c.json({ ok: false, error: result.error, message: result.message }, 422);
      case 'email_taken':
        return c.json({ ok: false, error: result.error, message: result.message }, 409);
      default:
        return c.json({ ok: false, error: 'unknown', message: result.message }, 500);
    }
  });

  // Organiser-only surface: list / admit / reject / allow-reset members. Each
  // route is gated by the Organiser check inside createOrganiserApp (403 for
  // non-Organisers).
  app.route('/api/organiser', createOrganiserApp({ auth: config.auth, db: config.db }));

  // Personal-site slug surface: the signed-in member's standalone "dibs on a
  // name" claim. Instant and unreviewed — nothing enters any queue; the
  // Verification queue lives under /api/site/verifications, fed by pending
  // Revisions at first Publish. Reuses auth + db from the config, so nothing
  // new is threaded through AppConfig.
  app.route('/api/slug', createSlugApp({ auth: config.auth, db: config.db }));

  // Personal-site authoring surface: the signed-in member's own lifecycle
  // state + Publish, their Draft (list/write + the sandboxed own-Draft
  // preview), the AI chat + prompt coach, and the Organiser-gated Revision
  // preview + Verification queue. Each audience is gated inside the sub-app;
  // the chat's upstream fetch is injected via config.siteChat.fetch —
  // production passes the platform fetch, tests a stub.
  app.route(
    '/api/site',
    createSiteApp({
      auth: config.auth,
      db: config.db,
      previewTokenSecret: config.previewTokenSecret,
      chat: config.siteChat,
    }),
  );

  // Lesson-progress surface: the signed-in member's per-lesson save/load +
  // one-shot legacy-localStorage migration. Session-gated inside the sub-app (a
  // session only exists for an admitted member, so that IS the gate). Uses auth +
  // db already in the config, so nothing new is threaded through AppConfig.
  app.route('/api/lesson-progress', createLessonProgressApp({ auth: config.auth, db: config.db }));

  // The "grill me" AI-coach proxy. Session-gated inside the sub-app (a session
  // only exists for an admitted member, so that IS the gate). The upstream fetch
  // is injected via config.grill.fetch — production passes the platform fetch;
  // tests pass a stub, so no test ever calls a real provider.
  app.route(
    '/api/grill',
    createGrillApp({ auth: config.auth, config: config.grill.config, fetch: config.grill.fetch }),
  );

  // Better Auth owns sign-in / sign-out / get-session / Google callback / etc.
  // It reads the client IP (rate-limit buckets, session ip records) from the
  // single-valued CLIENT_IP_HEADER, which only this mount may set: resolve the
  // client from Railway's x-forwarded-for and rebuild the request with it,
  // stripping any inbound copy so a caller can never choose their own bucket.
  app.on(['GET', 'POST'], '/api/auth/*', (c) => {
    const headers = new Headers(c.req.raw.headers);
    headers.delete(CLIENT_IP_HEADER);
    const ip = forwardedClientIp(c);
    if (ip) headers.set(CLIENT_IP_HEADER, ip);
    return config.auth.handler(new Request(c.req.raw, { headers }));
  });

  return app;
}

export type App = ReturnType<typeof createApp>;
