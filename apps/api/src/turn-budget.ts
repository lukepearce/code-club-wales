/**
 * turn-budget — the pure spend-control decision for the AI site chat.
 *
 * Two rolling windows, both env-tunable (CONTEXT.md "Spend controls"): a
 * short BURST window that stops a rapid-fire loop of low-effort prompts, and
 * a 24-hour DAILY budget. Rolling (not calendar) windows need no timezone
 * decisions and can never be gamed by posting either side of midnight. The
 * scarcity is deliberately aligned with the prompt coach: better prompts are
 * how you get more done.
 *
 * Pure: the caller reads the member's spent-turn timestamps and the clock;
 * this module only decides. The engine records a spent turn AFTER a
 * successful provider call, so a provider hiccup never burns a kid's turn —
 * but a clarifying question does (asking is the model working for you).
 */

/** The daily window: a rolling 24 hours. */
export const DAILY_WINDOW_MS = 24 * 60 * 60 * 1000;

/** The env-tunable limits (from env.ts SITE_CHAT_* via SiteChatConfig). */
export interface TurnBudgetConfig {
  /** Max turns inside the burst window. */
  burstLimit: number;
  /** The burst window's length, in minutes. */
  burstWindowMinutes: number;
  /** Max turns inside the rolling 24-hour window. */
  dailyLimit: number;
}

/**
 * The decision. When allowed, `remainingToday` is the daily budget left AFTER
 * this turn is spent — the engine reports it to the member verbatim. When
 * refused, the reason picks the friendly copy: 'daily' means come back
 * tomorrow; 'burst' means take a short breather.
 */
export type TurnDecision =
  { allowed: true; remainingToday: number } | { allowed: false; reason: 'burst' | 'daily' };

/**
 * Decide whether a member may spend a turn `now`, given the timestamps of
 * their previously spent turns. Turns are counted with a strict `>` against
 * each window's start, so a turn exactly one window old has just expired.
 * Timestamps AFTER `now` (clock skew) still count in both windows — the
 * budget fails closed rather than minting free turns.
 *
 * The daily check runs first: when both windows are exhausted, "come back
 * tomorrow" is the truthful message — waiting out the burst would not help.
 */
export function decideTurn(
  turnTimes: readonly Date[],
  now: Date,
  cfg: TurnBudgetConfig,
): TurnDecision {
  const dailyStart = now.getTime() - DAILY_WINDOW_MS;
  const burstStart = now.getTime() - cfg.burstWindowMinutes * 60 * 1000;

  let daily = 0;
  let burst = 0;
  for (const at of turnTimes) {
    const ms = at.getTime();
    if (ms > dailyStart) daily += 1;
    if (ms > burstStart) burst += 1;
  }

  if (daily >= cfg.dailyLimit) return { allowed: false, reason: 'daily' };
  if (burst >= cfg.burstLimit) return { allowed: false, reason: 'burst' };
  return { allowed: true, remainingToday: cfg.dailyLimit - daily - 1 };
}
