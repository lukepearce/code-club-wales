import type { SlugErrorCode } from '@codeclub/shared';

// Copy helpers for the Personal-site name, shared by the account page's claim
// form and the My Site publish flow's embedded claim step — one source for
// the host preview and the kid-readable slug-policy reasons.

/** The public host a Personal site is published at. */
export function personalSiteHost(slug: string): string {
  return `${slug}.codeclub.wales`;
}

/** Friendly, kid-readable copy for each slug-policy error code. */
export function slugReason(code: SlugErrorCode): string {
  switch (code) {
    case 'too_short':
      return 'Use at least 2 characters.';
    case 'too_long':
      return 'Use at most 30 characters.';
    case 'invalid_format':
      return 'Use lowercase letters, numbers and single hyphens only (no spaces or symbols).';
    case 'reserved':
      return 'That name is reserved. Please choose another.';
  }
}
