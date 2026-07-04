import { describe, expect, it } from 'vitest';
import { mintPreviewToken, verifyPreviewToken } from '../src/preview-token';

/**
 * preview-token — the bearer capability the sandboxed preview URLs carry.
 *
 * The sandbox CSP makes every preview document an OPAQUE ORIGIN, and browsers
 * withhold SameSite cookies from everything an opaque-origin document requests
 * (subresources AND in-preview navigations) — verified in headless Chromium.
 * So the preview surface cannot be cookie-gated: a session-gated mint endpoint
 * issues a short-lived signed token instead, and the token travels IN THE URL
 * PATH so relative links inside a member's HTML inherit it for free.
 *
 * Pure module: mint and verify are functions of (secret, scope, clock) — no
 * IO, no db. A token names exactly one scope: one member's Draft, or one
 * frozen Revision. Verify returns the scope or null; it never throws on
 * malformed input (tokens arrive from URLs).
 */

const SECRET = 'test-preview-secret';
const NOW = new Date('2026-07-04T19:00:00Z');
const LATER = new Date(NOW.getTime() + 60 * 60 * 1000);
const CREW_ID = '3f9a2c1e-6b4d-4e8f-9a0b-1c2d3e4f5a6b';
const REVISION_ID = '00000000-0000-4000-8000-000000000001';

describe('preview-token: mint → verify round-trip', () => {
  it('verifies a Draft-scoped token back to its crew member', () => {
    const token = mintPreviewToken(SECRET, { kind: 'draft', crewMemberId: CREW_ID }, LATER);
    expect(verifyPreviewToken(SECRET, token, NOW)).toEqual({
      kind: 'draft',
      crewMemberId: CREW_ID,
    });
  });

  it('verifies a Revision-scoped token back to its revision', () => {
    const token = mintPreviewToken(SECRET, { kind: 'revision', revisionId: REVISION_ID }, LATER);
    expect(verifyPreviewToken(SECRET, token, NOW)).toEqual({
      kind: 'revision',
      revisionId: REVISION_ID,
    });
  });

  it('is URL-path-safe: no slashes, dots-only separators survive a URL round-trip', () => {
    const token = mintPreviewToken(SECRET, { kind: 'draft', crewMemberId: CREW_ID }, LATER);
    // The token rides a path segment between slashes; it must never contain
    // one, and percent-encoding must be a no-op so relative resolution works.
    expect(token).not.toContain('/');
    expect(encodeURIComponent(token)).toBe(token);
  });
});

describe('preview-token: refusals', () => {
  it('refuses an expired token', () => {
    const token = mintPreviewToken(SECRET, { kind: 'draft', crewMemberId: CREW_ID }, NOW);
    // Expiry is exclusive: at the boundary instant the token is already dead.
    expect(verifyPreviewToken(SECRET, token, NOW)).toBeNull();
    expect(verifyPreviewToken(SECRET, token, new Date(NOW.getTime() + 1))).toBeNull();
  });

  it('still verifies just before expiry', () => {
    const token = mintPreviewToken(SECRET, { kind: 'draft', crewMemberId: CREW_ID }, LATER);
    expect(verifyPreviewToken(SECRET, token, new Date(LATER.getTime() - 1))).not.toBeNull();
  });

  it('refuses a token signed with a different secret', () => {
    const token = mintPreviewToken('other-secret', { kind: 'draft', crewMemberId: CREW_ID }, LATER);
    expect(verifyPreviewToken(SECRET, token, NOW)).toBeNull();
  });

  it('refuses a tampered payload (scope swap keeps the old signature)', () => {
    const draft = mintPreviewToken(SECRET, { kind: 'draft', crewMemberId: CREW_ID }, LATER);
    const revision = mintPreviewToken(SECRET, { kind: 'revision', revisionId: REVISION_ID }, LATER);
    const [, draftPayload] = draft.split('.');
    const [version, , revisionSignature] = revision.split('.');
    const franken = `${version}.${draftPayload}.${revisionSignature}`;
    expect(verifyPreviewToken(SECRET, franken, NOW)).toBeNull();
  });

  it.each([
    ['empty string', ''],
    ['not a token at all', 'index.html'],
    ['missing parts', 'v1.onlyonepart'],
    ['non-base64url payload', 'v1.!!!!.AAAA'],
    ['valid base64url but non-JSON payload', 'v1.bm90LWpzb24.AAAA'],
    ['unknown version', 'v9.AAAA.AAAA'],
  ])('never throws on malformed input: %s', (_label, input) => {
    expect(verifyPreviewToken(SECRET, input, NOW)).toBeNull();
  });
});
