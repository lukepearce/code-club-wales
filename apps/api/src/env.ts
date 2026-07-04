import { z } from 'zod';

/**
 * Raw process.env shape. Everything has a local-friendly default EXCEPT
 * DATABASE_URL, which must always be supplied (Railway provides it in prod;
 * the test harness provides an ephemeral container URL).
 */
const RawEnv = z.object({
  DATABASE_URL: z.string().min(1),
  PORT: z.coerce.number().int().positive().default(3000),
  BETTER_AUTH_SECRET: z.string().min(1).default('dev-secret-change-me-in-production'),
  BETTER_AUTH_URL: z.string().min(1).default('http://localhost:3000'),
  // Comma-separated. The SPA dev origin by default.
  TRUSTED_ORIGINS: z.string().default('http://localhost:5173'),
  // When set, Better Auth scopes the session cookie to this domain so it is
  // valid across my.* and api.*. Leave unset locally (localhost) so cookies work.
  COOKIE_DOMAIN: z.string().optional(),
  GOOGLE_CLIENT_ID: z.string().default(''),
  GOOGLE_CLIENT_SECRET: z.string().default(''),
  // Comma-separated usernames bootstrapped as Organisers at join (auto-flagged
  // is_organiser and auto-admitted). Consumed by the join coordinator.
  ORGANISER_USERNAMES: z.string().default(''),
  // Cloudflare Turnstile secret key — used server-side to verify the join
  // widget's token (the JOIN path only). Defaults to Cloudflare's DOCUMENTED
  // dev TEST secret (always passes), so local dev + tests work end to end with
  // the matching test site key. HUMAN HANDOFF: set the real secret in prod.
  TURNSTILE_SECRET: z.string().min(1).default('1x0000000000000000000000000000000AA'),
  // The "grill me" AI-coach proxy (POST /api/grill). The provider key lives ONLY
  // here — it never reaches the browser. Empty by default so a fresh clone (and
  // every test) runs without a key; the endpoint answers 503 until one is set.
  // Also reads OPENROUTER_API_KEY, matching the old serverless function.
  GRILL_API_KEY: z.string().default(''),
  OPENROUTER_API_KEY: z.string().default(''),
  // OpenAI-compatible base URL + model id. Defaults match the old function: the
  // free Llama id, so a fresh clone never spends by surprise. HUMAN HANDOFF: any
  // real deployment must set GRILL_MODEL to a PAID id (the :free tier is rate-
  // limited to uselessness — see CONTEXT.md).
  GRILL_BASE_URL: z.string().min(1).default('https://openrouter.ai/api/v1'),
  GRILL_MODEL: z.string().min(1).default('meta-llama/llama-3.3-70b-instruct:free'),
  // The AI site-chat engine (POST /api/site/chat) — the grill pattern: key
  // lives ONLY here, empty by default so a fresh clone (and every test) runs
  // without one; the endpoint answers 503 until it is set. Falls back to
  // OPENROUTER_API_KEY like grill.
  SITE_CHAT_API_KEY: z.string().default(''),
  // OpenAI-compatible base URL + model id. The default model is the free
  // Llama id so a fresh clone never spends by surprise. HUMAN HANDOFF:
  // deployment must set SITE_CHAT_MODEL to a PAID Sonnet-class id (issue #16
  // infra pre-flight) — full-file edits are a harder task than grill's
  // interviewing, and the :free tier is rate-limited to uselessness.
  SITE_CHAT_BASE_URL: z.string().min(1).default('https://openrouter.ai/api/v1'),
  SITE_CHAT_MODEL: z.string().min(1).default('meta-llama/llama-3.3-70b-instruct:free'),
  // Per-turn output-token cap plus the burst/daily turn budgets — all
  // env-tunable spend controls (CONTEXT.md "Personal-site authoring").
  SITE_CHAT_MAX_OUTPUT_TOKENS: z.coerce.number().int().positive().default(8000),
  SITE_CHAT_BURST_LIMIT: z.coerce.number().int().positive().default(10),
  SITE_CHAT_BURST_WINDOW_MINUTES: z.coerce.number().int().positive().default(5),
  SITE_CHAT_DAILY_LIMIT: z.coerce.number().int().positive().default(60),
});

export interface AppEnv {
  databaseUrl: string;
  port: number;
  betterAuthSecret: string;
  betterAuthUrl: string;
  trustedOrigins: string[];
  cookieDomain?: string;
  google: { clientId: string; clientSecret: string };
  organiserUsernames: string[];
  turnstileSecret: string;
  grill: { apiKey: string; baseUrl: string; model: string };
  siteChat: {
    apiKey: string;
    baseUrl: string;
    model: string;
    maxOutputTokens: number;
    burstLimit: number;
    burstWindowMinutes: number;
    dailyLimit: number;
  };
}

const splitList = (value: string): string[] =>
  value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);

export function loadEnv(source: NodeJS.ProcessEnv = process.env): AppEnv {
  const parsed = RawEnv.parse(source);
  return {
    databaseUrl: parsed.DATABASE_URL,
    port: parsed.PORT,
    betterAuthSecret: parsed.BETTER_AUTH_SECRET,
    betterAuthUrl: parsed.BETTER_AUTH_URL,
    trustedOrigins: splitList(parsed.TRUSTED_ORIGINS),
    cookieDomain: parsed.COOKIE_DOMAIN || undefined,
    google: { clientId: parsed.GOOGLE_CLIENT_ID, clientSecret: parsed.GOOGLE_CLIENT_SECRET },
    organiserUsernames: splitList(parsed.ORGANISER_USERNAMES),
    turnstileSecret: parsed.TURNSTILE_SECRET,
    grill: {
      // GRILL_API_KEY wins; OPENROUTER_API_KEY is the documented fallback.
      apiKey: parsed.GRILL_API_KEY || parsed.OPENROUTER_API_KEY,
      baseUrl: parsed.GRILL_BASE_URL,
      model: parsed.GRILL_MODEL,
    },
    siteChat: {
      // SITE_CHAT_API_KEY wins; OPENROUTER_API_KEY is the documented fallback.
      apiKey: parsed.SITE_CHAT_API_KEY || parsed.OPENROUTER_API_KEY,
      baseUrl: parsed.SITE_CHAT_BASE_URL,
      model: parsed.SITE_CHAT_MODEL,
      maxOutputTokens: parsed.SITE_CHAT_MAX_OUTPUT_TOKENS,
      burstLimit: parsed.SITE_CHAT_BURST_LIMIT,
      burstWindowMinutes: parsed.SITE_CHAT_BURST_WINDOW_MINUTES,
      dailyLimit: parsed.SITE_CHAT_DAILY_LIMIT,
    },
  };
}
