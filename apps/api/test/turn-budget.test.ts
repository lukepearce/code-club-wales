import { describe, expect, it } from 'vitest';
import { DAILY_WINDOW_MS, decideTurn, type TurnBudgetConfig } from '../src/turn-budget';

/**
 * turn-budget — pure unit tests (no container). The engine reads the member's
 * spent-turn timestamps; decideTurn owns the burst/daily rolling-window
 * decision and the post-spend remainingToday count.
 */

const CFG: TurnBudgetConfig = { burstLimit: 3, burstWindowMinutes: 5, dailyLimit: 10 };

const NOW = new Date('2026-07-04T15:00:00Z');

/** A Date `minutes` before NOW. */
function minutesAgo(minutes: number): Date {
  return new Date(NOW.getTime() - minutes * 60 * 1000);
}

describe('turn-budget: allowed turns', () => {
  it('allows a member with no spent turns, with the full budget minus this turn', () => {
    expect(decideTurn([], NOW, CFG)).toEqual({ allowed: true, remainingToday: 9 });
  });

  it('counts spent turns against remainingToday (post-spend semantics)', () => {
    const spent = [minutesAgo(60), minutesAgo(120)];
    expect(decideTurn(spent, NOW, CFG)).toEqual({ allowed: true, remainingToday: 7 });
  });

  it('ignores turns older than the rolling 24-hour window', () => {
    const spent = [
      new Date(NOW.getTime() - DAILY_WINDOW_MS - 1), // just expired
      minutesAgo(25 * 60), // 25h ago
    ];
    expect(decideTurn(spent, NOW, CFG)).toEqual({ allowed: true, remainingToday: 9 });
  });

  it('a turn exactly one window old has just expired (strict > at the edge)', () => {
    const dailyEdge = new Date(NOW.getTime() - DAILY_WINDOW_MS);
    expect(decideTurn([dailyEdge], NOW, CFG)).toEqual({ allowed: true, remainingToday: 9 });

    const burstEdge = minutesAgo(CFG.burstWindowMinutes);
    const decision = decideTurn([burstEdge, burstEdge, burstEdge], NOW, CFG);
    // Three turns AT the burst edge count for the day but not the burst.
    expect(decision).toEqual({ allowed: true, remainingToday: 6 });
  });
});

describe('turn-budget: burst refusals', () => {
  it('refuses the turn that would exceed the burst limit', () => {
    const spent = [minutesAgo(1), minutesAgo(2), minutesAgo(3)];
    expect(decideTurn(spent, NOW, CFG)).toEqual({ allowed: false, reason: 'burst' });
  });

  it('allows again once a turn slides out of the burst window', () => {
    const spent = [minutesAgo(1), minutesAgo(2), minutesAgo(6)];
    expect(decideTurn(spent, NOW, CFG)).toEqual({ allowed: true, remainingToday: 6 });
  });

  it('counts future-stamped turns (clock skew fails closed)', () => {
    const future = new Date(NOW.getTime() + 60 * 1000);
    expect(decideTurn([future, minutesAgo(1), minutesAgo(2)], NOW, CFG)).toEqual({
      allowed: false,
      reason: 'burst',
    });
  });
});

describe('turn-budget: daily refusals', () => {
  it('refuses the turn that would exceed the daily limit, even with the burst window clear', () => {
    // Ten turns spread over the day, all outside the 5-minute burst window.
    const spent = Array.from({ length: CFG.dailyLimit }, (_, i) => minutesAgo(30 + i * 60));
    expect(decideTurn(spent, NOW, CFG)).toEqual({ allowed: false, reason: 'daily' });
  });

  it('daily wins when both windows are exhausted (come back tomorrow is the truth)', () => {
    const spent = Array.from({ length: CFG.dailyLimit }, (_, i) => minutesAgo(i * 0.5));
    expect(decideTurn(spent, NOW, CFG)).toEqual({ allowed: false, reason: 'daily' });
  });

  it('allows again once a turn slides out of the daily window', () => {
    const spent = [
      new Date(NOW.getTime() - DAILY_WINDOW_MS - 1000),
      ...Array.from({ length: CFG.dailyLimit - 1 }, (_, i) => minutesAgo(30 + i * 60)),
    ];
    expect(decideTurn(spent, NOW, CFG)).toEqual({ allowed: true, remainingToday: 0 });
  });
});

describe('turn-budget: config is honoured (env-tunable limits)', () => {
  it('applies tiny limits exactly', () => {
    const tiny: TurnBudgetConfig = { burstLimit: 1, burstWindowMinutes: 1, dailyLimit: 2 };
    expect(decideTurn([], NOW, tiny)).toEqual({ allowed: true, remainingToday: 1 });
    expect(decideTurn([minutesAgo(0.5)], NOW, tiny)).toEqual({ allowed: false, reason: 'burst' });
    expect(decideTurn([minutesAgo(2)], NOW, tiny)).toEqual({ allowed: true, remainingToday: 0 });
    expect(decideTurn([minutesAgo(2), minutesAgo(4)], NOW, tiny)).toEqual({
      allowed: false,
      reason: 'daily',
    });
  });
});
