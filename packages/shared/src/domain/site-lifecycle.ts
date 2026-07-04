/**
 * Site lifecycle — the Personal-site state machine (CONTEXT.md "Personal-site
 * authoring"): unclaimed → building (claimed) → awaiting verification (first
 * Publish requested) → live.
 *
 * The single Verification gate sits at FIRST Publish, not at claim: claiming a
 * slug is instant and unreviewed, and later Publishes are instant re-points.
 * Two transitions carry the trust model: `reject` refuses the CONTENT and
 * keeps the name (the member returns to the editor, Draft intact), and
 * `unpublish` is a trust reset (the site comes off the air AND the verified
 * stamp is cleared, so the next Publish re-enters Verification).
 *
 * Pure: no IO, no DB, no clock. The API COMPOSES this module — it derives the
 * state from a crew_member row, asks decideSiteAction whether an action is
 * allowed, and owns only the side effects (snapshots, pointer updates,
 * timestamp stamps). Refusals are machine-readable reason codes (the
 * SlugErrorCode pattern), never free-text.
 */

/** The four states of a member's Personal site. */
export type SiteState = 'unclaimed' | 'building' | 'awaiting_verification' | 'live';

/** Every action the lifecycle admits, member- and Organiser-side alike. */
export type SiteAction =
  'claim' | 'publish' | 'verify' | 'reject' | 'unpublish' | 'rollback' | 'release_slug';

/** All states, in lifecycle order — for exhaustive iteration (tests, tables). */
export const SITE_STATES: readonly SiteState[] = [
  'unclaimed',
  'building',
  'awaiting_verification',
  'live',
];

/** All actions — for exhaustive iteration (tests, tables). */
export const SITE_ACTIONS: readonly SiteAction[] = [
  'claim',
  'publish',
  'verify',
  'reject',
  'unpublish',
  'rollback',
  'release_slug',
];

/**
 * Distinct, machine-readable reasons an action can be refused in the current
 * state. Callers switch on these rather than parsing human-readable text.
 */
export type SiteActionRefusalReason =
  'already_claimed' | 'slug_required' | 'nothing_pending' | 'not_live' | 'not_claimed';

/** The outcome of asking whether an action is allowed in a state. */
export type SiteActionDecision =
  { allowed: true; next: SiteState } | { allowed: false; reason: SiteActionRefusalReason };

/** The crew_member columns the state is derived from (snake_case, row-shaped). */
export interface SiteStateSource {
  slug: string | null;
  pending_revision_id: string | null;
  live_revision_id: string | null;
}

/**
 * Derive the lifecycle state from a crew_member row. Precedence: no slug is
 * unclaimed (a slugless row can never present as pending or live); a pending
 * Revision means a review is owed, so it wins over the live pointer (the
 * lifecycle never produces both, but the derivation stays deterministic); a
 * live pointer means on the air; otherwise the member is building.
 *
 * Deliberately IGNORES slug_verified_at: old claimed-awaiting-verification
 * rows (the pre-rewire model queued Verification at claim) read as building —
 * nothing is pending until a first Publish arrives.
 */
export function deriveSiteState(source: SiteStateSource): SiteState {
  if (source.slug == null) return 'unclaimed';
  if (source.pending_revision_id != null) return 'awaiting_verification';
  if (source.live_revision_id != null) return 'live';
  return 'building';
}

function allowed(next: SiteState): SiteActionDecision {
  return { allowed: true, next };
}

function refused(reason: SiteActionRefusalReason): SiteActionDecision {
  return { allowed: false, reason };
}

/**
 * The full decision table: is `action` allowed in `state`, and where does it
 * land? Exhaustive over every state/action pair — the switch has no default,
 * so adding a state or action is a compile error until every pair is decided.
 *
 *   claim         unclaimed → building; refused elsewhere (already_claimed).
 *   publish       building → awaiting_verification (first Publish, or first
 *                 after a trust reset); awaiting_verification stays awaiting
 *                 (re-publish replaces the pending Revision); live stays live
 *                 (instant re-point); unclaimed refused (slug_required — the
 *                 publish flow embeds the claim step).
 *   verify        awaiting_verification → live; else nothing_pending.
 *   reject        awaiting_verification → building (keeps name AND Draft);
 *                 else nothing_pending.
 *   unpublish     live → building (trust reset); else not_live.
 *   rollback      live → live (re-point among past Revisions); else not_live.
 *   release_slug  any claimed state → unclaimed (frees the name; Draft kept);
 *                 unclaimed refused (not_claimed).
 */
export function decideSiteAction(state: SiteState, action: SiteAction): SiteActionDecision {
  switch (action) {
    case 'claim':
      return state === 'unclaimed' ? allowed('building') : refused('already_claimed');
    case 'publish':
      if (state === 'unclaimed') return refused('slug_required');
      if (state === 'live') return allowed('live');
      return allowed('awaiting_verification');
    case 'verify':
      return state === 'awaiting_verification' ? allowed('live') : refused('nothing_pending');
    case 'reject':
      return state === 'awaiting_verification' ? allowed('building') : refused('nothing_pending');
    case 'unpublish':
      return state === 'live' ? allowed('building') : refused('not_live');
    case 'rollback':
      return state === 'live' ? allowed('live') : refused('not_live');
    case 'release_slug':
      return state === 'unclaimed' ? refused('not_claimed') : allowed('unclaimed');
  }
}
