/**
 * Slug policy — the rules for a Crew member's Personal site subdomain.
 *
 * A slug is the public label in `<slug>.codeclub.wales`, so it must be a
 * DNS-safe label AND must not collide with an infrastructure subdomain or an
 * already-deployed Personal site. Pure: no IO, no DB, no network. Apps COMPOSE
 * these helpers; they never reimplement the rules. A raw candidate is reduced to
 * a single canonical form (trimmed + lowercased) and then checked against
 * length, DNS-safe format, and the reserved list before it can be claimed.
 *
 * Distinct from username-policy: usernames are private identities that allow
 * underscores; a slug is a public DNS label — hyphens only, no underscores, no
 * leading/trailing/double hyphens — and validation reports machine-readable
 * error codes rather than free-text reasons.
 */

/** Minimum length of a normalised slug (inclusive). */
const MIN_LENGTH = 2;

/** Maximum length of a normalised slug (inclusive). */
const MAX_LENGTH = 30;

/**
 * A DNS-safe label: one or more alphanumerics, then zero or more groups of a
 * SINGLE hyphen followed by one or more alphanumerics. This forbids a leading
 * hyphen, a trailing hyphen, and consecutive ("double") hyphens in one pattern,
 * while allowing single internal hyphens like `alex-c`.
 */
const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * Infrastructure subdomains that must never become a slug — they collide with
 * system subdomains, routes, or roles. Matches the reserved denylist enforced at
 * signup (see CONTEXT.md).
 */
const RESERVED_INFRA: readonly string[] = [
  'www',
  'my',
  'api',
  'auth',
  'mail',
  'admin',
  'docs',
  'crew',
  'learn',
];

/**
 * Slugs of Personal sites already deployed at `<slug>.codeclub.wales`. Reserved
 * so a new claim cannot shadow an existing live site.
 */
const DEPLOYED_PERSONAL_SITES: readonly string[] = [
  'alex-c',
  'nathanb',
  'nicholasalinta',
  // Older slug forms kept reserved alongside the live ones until the Crew's
  // canonical slugs are settled with the Organiser.
  'nathan-h',
  'nicholas-h',
];

/**
 * Every slug that is reserved by default: infrastructure subdomains plus the
 * currently-deployed Personal sites. Compared against the NORMALISED candidate,
 * so casing and surrounding whitespace cannot smuggle one past the gate.
 */
export const RESERVED_SLUGS: readonly string[] = [
  ...RESERVED_INFRA,
  ...DEPLOYED_PERSONAL_SITES,
];

/**
 * Distinct, machine-readable reasons a slug candidate can be rejected. Callers
 * switch on these rather than parsing human-readable text.
 */
export type SlugErrorCode = 'too_short' | 'too_long' | 'invalid_format' | 'reserved';

/** The result of validating a raw slug candidate. */
export type SlugValidation =
  | { ok: true; value: string }
  | { ok: false; errors: SlugErrorCode[] };

/**
 * Reduce a raw candidate to its single canonical form: surrounding whitespace
 * trimmed and the whole string lowercased.
 *
 * Idempotent by construction — the output is already trimmed and lowercased, so
 * normalise(normalise(x)) === normalise(x).
 */
export function normalise(raw: string): string {
  return raw.trim().toLowerCase();
}

/**
 * Validate a raw slug candidate. Normalises first, then collects every failing
 * error code from the length, DNS-safe format, and reserved-list checks. On
 * success it yields the canonical `value` that callers should persist as the
 * slug.
 *
 * `extraReserved` is an injectable seam for reservations the pure module cannot
 * know statically — e.g. slugs already claimed by other Crew members, so a claim
 * cannot collide. Each entry is normalised before comparison, so casing and
 * whitespace in the extra list cannot let a collision slip through.
 */
export function validate(
  raw: string,
  extraReserved: readonly string[] = [],
): SlugValidation {
  const value = normalise(raw);
  const errors: SlugErrorCode[] = [];

  if (value.length < MIN_LENGTH) {
    errors.push('too_short');
  } else if (value.length > MAX_LENGTH) {
    errors.push('too_long');
  }

  if (!SLUG_PATTERN.test(value)) {
    errors.push('invalid_format');
  }

  const reserved = new Set<string>([
    ...RESERVED_SLUGS,
    ...extraReserved.map(normalise),
  ]);
  if (reserved.has(value)) {
    errors.push('reserved');
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return { ok: true, value };
}
