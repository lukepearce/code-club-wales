import { describe, expect, it } from 'vitest';
import {
  decideSiteAction,
  deriveSiteState,
  SITE_ACTIONS,
  SITE_STATES,
  type SiteAction,
  type SiteState,
} from './site-lifecycle.js';

describe('site-lifecycle: deriveSiteState', () => {
  it('reads no slug as unclaimed, whatever the pointers say', () => {
    expect(deriveSiteState({ slug: null, pending_revision_id: null, live_revision_id: null })).toBe(
      'unclaimed',
    );
    // Defensive: a slugless row can never present as pending or live.
    expect(
      deriveSiteState({ slug: null, pending_revision_id: 'rev-1', live_revision_id: null }),
    ).toBe('unclaimed');
    expect(
      deriveSiteState({ slug: null, pending_revision_id: null, live_revision_id: 'rev-1' }),
    ).toBe('unclaimed');
  });

  it('reads a pending Revision as awaiting_verification', () => {
    expect(
      deriveSiteState({ slug: 'ada', pending_revision_id: 'rev-1', live_revision_id: null }),
    ).toBe('awaiting_verification');
  });

  it('prefers awaiting_verification over live when both pointers are set', () => {
    // The lifecycle never produces both, but the derivation must still answer
    // deterministically: a pending Revision means a review is owed.
    expect(
      deriveSiteState({ slug: 'ada', pending_revision_id: 'rev-2', live_revision_id: 'rev-1' }),
    ).toBe('awaiting_verification');
  });

  it('reads a live pointer (and no pending) as live', () => {
    expect(
      deriveSiteState({ slug: 'ada', pending_revision_id: null, live_revision_id: 'rev-1' }),
    ).toBe('live');
  });

  it('reads a slug with neither pointer as building', () => {
    expect(
      deriveSiteState({ slug: 'ada', pending_revision_id: null, live_revision_id: null }),
    ).toBe('building');
  });

  it('maps the old claimed-awaiting-verification rows to building (data mapping)', () => {
    // Pre-rewire rows had a slug and no pointers — with or without the old
    // verified stamp, nothing is pending until a first Publish arrives. The
    // derivation reads ONLY slug + pointers, so such rows are building.
    expect(
      deriveSiteState({ slug: 'legacy', pending_revision_id: null, live_revision_id: null }),
    ).toBe('building');
  });
});

/**
 * The full decision table, EVERY state x action pair (4 x 7 = 28). Each entry
 * is either the next state (allowed) or the refusal reason (refused) — the
 * single source of truth these tests assert exhaustively.
 */
const TABLE: Record<SiteState, Record<SiteAction, { next: SiteState } | { reason: string }>> = {
  unclaimed: {
    claim: { next: 'building' },
    publish: { reason: 'slug_required' },
    verify: { reason: 'nothing_pending' },
    reject: { reason: 'nothing_pending' },
    unpublish: { reason: 'not_live' },
    rollback: { reason: 'not_live' },
    release_slug: { reason: 'not_claimed' },
  },
  building: {
    claim: { reason: 'already_claimed' },
    publish: { next: 'awaiting_verification' },
    verify: { reason: 'nothing_pending' },
    reject: { reason: 'nothing_pending' },
    unpublish: { reason: 'not_live' },
    rollback: { reason: 'not_live' },
    release_slug: { next: 'unclaimed' },
  },
  awaiting_verification: {
    claim: { reason: 'already_claimed' },
    publish: { next: 'awaiting_verification' },
    verify: { next: 'live' },
    reject: { next: 'building' },
    unpublish: { reason: 'not_live' },
    rollback: { reason: 'not_live' },
    release_slug: { next: 'unclaimed' },
  },
  live: {
    claim: { reason: 'already_claimed' },
    publish: { next: 'live' },
    verify: { reason: 'nothing_pending' },
    reject: { reason: 'nothing_pending' },
    unpublish: { next: 'building' },
    rollback: { next: 'live' },
    release_slug: { next: 'unclaimed' },
  },
};

describe('site-lifecycle: decideSiteAction — every state/action pair', () => {
  for (const state of SITE_STATES) {
    for (const action of SITE_ACTIONS) {
      const expected = TABLE[state][action];
      if ('next' in expected) {
        it(`allows ${action} from ${state} → ${expected.next}`, () => {
          expect(decideSiteAction(state, action)).toEqual({
            allowed: true,
            next: expected.next,
          });
        });
      } else {
        it(`refuses ${action} from ${state} (${expected.reason})`, () => {
          expect(decideSiteAction(state, action)).toEqual({
            allowed: false,
            reason: expected.reason,
          });
        });
      }
    }
  }

  it('covers all 28 pairs (4 states x 7 actions)', () => {
    expect(SITE_STATES.length * SITE_ACTIONS.length).toBe(28);
  });
});

describe('site-lifecycle: the load-bearing transitions by name', () => {
  it('publish from building enters Verification (first Publish, or first after a trust reset)', () => {
    expect(decideSiteAction('building', 'publish')).toEqual({
      allowed: true,
      next: 'awaiting_verification',
    });
  });

  it('re-publish while awaiting_verification stays awaiting (the pending Revision is replaced)', () => {
    expect(decideSiteAction('awaiting_verification', 'publish')).toEqual({
      allowed: true,
      next: 'awaiting_verification',
    });
  });

  it('publish while live stays live (instant re-point, no re-review)', () => {
    expect(decideSiteAction('live', 'publish')).toEqual({ allowed: true, next: 'live' });
  });

  it('reject keeps the name: awaiting_verification returns to building, never unclaimed', () => {
    expect(decideSiteAction('awaiting_verification', 'reject')).toEqual({
      allowed: true,
      next: 'building',
    });
  });

  it('unpublish revokes trust: live returns to building, so the next Publish re-enters Verification', () => {
    expect(decideSiteAction('live', 'unpublish')).toEqual({ allowed: true, next: 'building' });
    expect(decideSiteAction('building', 'publish')).toEqual({
      allowed: true,
      next: 'awaiting_verification',
    });
  });

  it('release_slug frees the name from every claimed state, refused only when unclaimed', () => {
    expect(decideSiteAction('building', 'release_slug')).toEqual({
      allowed: true,
      next: 'unclaimed',
    });
    expect(decideSiteAction('awaiting_verification', 'release_slug')).toEqual({
      allowed: true,
      next: 'unclaimed',
    });
    expect(decideSiteAction('live', 'release_slug')).toEqual({
      allowed: true,
      next: 'unclaimed',
    });
    expect(decideSiteAction('unclaimed', 'release_slug')).toEqual({
      allowed: false,
      reason: 'not_claimed',
    });
  });
});
