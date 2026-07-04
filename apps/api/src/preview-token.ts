import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * preview-token — the bearer capability the sandboxed preview URLs carry.
 *
 * The preview surface CANNOT be cookie-gated: its sandbox CSP makes every
 * preview document an opaque origin, and browsers withhold SameSite cookies
 * from everything an opaque-origin document requests — subresources and
 * in-preview link navigations alike (verified in headless Chromium; the
 * iframe's own navigation was the only request that carried the session).
 * So a session-gated endpoint MINTS a short-lived token, and the token rides
 * the URL PATH (`/api/site/preview/<token>/style.css`), where relative links
 * inside a member's HTML inherit it for free.
 *
 * A token names exactly ONE scope — one member's Draft, or one frozen
 * Revision — and grants nothing but reading that scope's files, so a token
 * leaking from a preview URL is bounded: it exposes content its holder could
 * already see rendered, and it dies at expiry. HMAC-SHA256 over a
 * domain-separated context, base64url throughout, so the token is URL-safe
 * with no percent-encoding. Stateless by design: nothing to store, nothing to
 * clean up, and verify is a pure function of (secret, token, clock).
 */

/** What a preview token unlocks: one Draft, or one frozen Revision. */
export type PreviewScope =
  { kind: 'draft'; crewMemberId: string } | { kind: 'revision'; revisionId: string };

/** Version tag — bump if the payload shape ever changes. */
const VERSION = 'v1';

/** Domain separation: a Better Auth-derived secret can never sign anything
 * else that verifies here, and vice versa. */
const CONTEXT = 'codeclub-site-preview-v1';

/** The signed payload, as serialised into the token. */
interface TokenPayload {
  scope: PreviewScope;
  /** Expiry as epoch milliseconds (exclusive: dead AT this instant). */
  exp: number;
}

function signature(secret: string, payloadB64: string): Buffer {
  return createHmac('sha256', secret).update(`${CONTEXT}.${payloadB64}`).digest();
}

/**
 * Mint a token unlocking `scope` until `expiresAt` (exclusive). The caller
 * owns the gate (session for a Draft, Organiser for a Revision) and the TTL.
 */
export function mintPreviewToken(secret: string, scope: PreviewScope, expiresAt: Date): string {
  const payload: TokenPayload = { scope, exp: expiresAt.getTime() };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signature(secret, payloadB64).toString('base64url');
  return `${VERSION}.${payloadB64}.${sig}`;
}

/** The payload's runtime shape check — tokens arrive from URLs, trust nothing. */
function parsePayload(raw: unknown): TokenPayload | null {
  if (typeof raw !== 'object' || raw == null) return null;
  const candidate = raw as { scope?: unknown; exp?: unknown };
  if (typeof candidate.exp !== 'number') return null;
  const scope = candidate.scope as
    { kind?: unknown; crewMemberId?: unknown; revisionId?: unknown } | null | undefined;
  if (typeof scope !== 'object' || scope == null) return null;
  if (scope.kind === 'draft' && typeof scope.crewMemberId === 'string') {
    return { scope: { kind: 'draft', crewMemberId: scope.crewMemberId }, exp: candidate.exp };
  }
  if (scope.kind === 'revision' && typeof scope.revisionId === 'string') {
    return { scope: { kind: 'revision', revisionId: scope.revisionId }, exp: candidate.exp };
  }
  return null;
}

/**
 * The scope a token unlocks at `now`, or null for ANY refusal — expired,
 * tampered, wrong secret, wrong version, or plain garbage. Never throws:
 * tokens come straight out of request paths. Signature is checked first
 * (constant-time), so nothing unsigned is ever parsed as JSON… beyond the
 * base64url decode itself, which cannot throw.
 */
export function verifyPreviewToken(secret: string, token: string, now: Date): PreviewScope | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [version, payloadB64, sigB64] = parts;
  if (version !== VERSION || !payloadB64 || !sigB64) return null;

  const expected = signature(secret, payloadB64);
  const presented = Buffer.from(sigB64, 'base64url');
  if (presented.length !== expected.length || !timingSafeEqual(presented, expected)) {
    return null;
  }

  let payload: TokenPayload | null;
  try {
    payload = parsePayload(JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')));
  } catch {
    return null;
  }
  if (payload == null) return null;
  if (now.getTime() >= payload.exp) return null;
  return payload.scope;
}
