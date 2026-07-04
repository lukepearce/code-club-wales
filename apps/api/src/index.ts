import { serve } from '@hono/node-server';
import { createTurnstileVerifier } from '@codeclub/shared';
import { setEmail, type SetEmailInput } from './account';
import { createApp } from './app';
import { createAuth } from './auth';
import { createDb, type DbOrTx } from './db/client';
import { applyMigrations } from './db/migrate';
import { loadEnv } from './env';
import { completeGoogleJoin, type CompleteGoogleJoinInput } from './google';
import { joinCrew, type JoinInput } from './join';
import { resetPassword, type ResetInput } from './reset';

async function main(): Promise<void> {
  const env = loadEnv();
  const { db } = createDb(env.databaseUrl);

  // Migrations run as a startup hook (Railway container) before serving.
  await applyMigrations(db);

  // One auth-config builder, reused for the pooled instance and for the
  // transaction-bound instance the join coordinator needs (so signUp + the
  // crew_member insert share a transaction).
  const makeAuth = (database: DbOrTx) =>
    createAuth({
      db: database,
      secret: env.betterAuthSecret,
      baseURL: env.betterAuthUrl,
      trustedOrigins: env.trustedOrigins,
      cookieDomain: env.cookieDomain,
      google: env.google,
    });

  const auth = makeAuth(db);

  // Turnstile verifier bound to the real secret + the platform fetch. The join
  // coordinator is the ONLY consumer (the join path is the only bot-gated path).
  const turnstile = createTurnstileVerifier({
    secret: env.turnstileSecret,
    fetch: (url, init) => fetch(url, init),
  });

  const app = createApp({
    auth,
    db,
    trustedOrigins: env.trustedOrigins,
    // The preview tokens ride the Better Auth secret — domain-separated inside
    // preview-token.ts, so neither secret's signatures verify as the other's.
    previewTokenSecret: env.betterAuthSecret,
    joinCrew: (input: JoinInput) =>
      joinCrew({ db, makeAuth, organiserUsernames: env.organiserUsernames, turnstile }, input),
    resetPassword: (input: ResetInput) => resetPassword({ db, makeAuth }, input),
    completeGoogleJoin: (input: CompleteGoogleJoinInput) =>
      completeGoogleJoin({ db, organiserUsernames: env.organiserUsernames }, input),
    setEmail: (input: SetEmailInput) => setEmail({ db, auth }, input),
    // The AI-coach proxy: env-driven provider config + the platform fetch as the
    // upstream seam (tests inject a stub instead).
    grill: { config: env.grill, fetch: (url, init) => fetch(url, init) },
    // The AI site-chat engine — same seam pattern, its own SITE_CHAT_* config.
    siteChat: { config: env.siteChat, fetch: (url, init) => fetch(url, init) },
  });

  serve({ fetch: app.fetch, port: env.port }, (info) => {
    console.log(`[api] listening on http://localhost:${info.port}`);
  });
}

main().catch((error: unknown) => {
  console.error('[api] failed to start', error);
  process.exit(1);
});
