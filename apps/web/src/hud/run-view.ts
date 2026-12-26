import type {
  Goal,
  GoalProgress,
  LoadProgressEvent,
  RunStatusEvent,
  SimSpeed,
} from '@gridlock/contracts';
import type { FirstKey, TranslationParams } from '../i18n';

// What the HUD shows of a run (C15's `runStatus`): stars, the gridlock meter,
// the money and each goal's figure. Pure, so it is tested without a browser.

/**
 * A step of the loading veil: the worker's own two (C14's `loadProgress`),
 * then `saved` while a level's saved edits are played again.
 */
export type VeilStep = LoadProgressEvent['step'] | 'saved';

/**
 * How full the loading bar is at each step (04-screens.md › Loading): the
 * roads take the first 60%, the traffic the rest, and bringing back saved
 * roads comes last. The bar shows a point within the step it is on, and
 * moves in steps.
 */
export function loadPercent(step: VeilStep): number {
  return step === 'roads' ? 30 : step === 'traffic' ? 80 : 95;
}

/**
 * What the loading veil tells a screen reader, as a translation key; null for
 * nothing. The first load of a page says "Opening the town…" once (`told`:
 * its live region is on the page and ready to be filled). A later load (a
 * rewind, another try) is routine and says nothing. Any load that runs long
 * (`slow`, after 8 seconds) says "Still working…", first or later: that is
 * when the Reload button appears, and a player who can't see it needs to know.
 */
export function veilAnnouncement(load: {
  later: boolean;
  told: boolean;
  slow: boolean;
}): FirstKey | null {
  if (load.slow) return 'loading.slow';
  return load.told && !load.later ? 'loading.titlePlain' : null;
}

/** The meter's colour: good under half, a warning from half, alarm from 85% (handoff, 03-components). */
export type MeterState = 'good' | 'warn' | 'alarm';

export const METER_WARN = 0.5;
export const METER_ALARM = 0.85;

export function meterState(gridlock: number): MeterState {
  return gridlock >= METER_ALARM ? 'alarm' : gridlock >= METER_WARN ? 'warn' : 'good';
}

/** The meter as a whole percentage, never 100 until it is full. */
export function meterPercent(gridlock: number): number {
  return gridlock >= 1 ? 100 : Math.min(99, Math.round(gridlock * 100));
}

/** Dollars with thousands separators: 2500000 → "2,500,000". */
export function dollars(amount: number): string {
  const whole = Math.round(Math.abs(amount)).toString();
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return amount < 0 ? `−${grouped}` : grouped;
}

/**
 * Money for a narrow chip: "$2.4M" from a million up, "$700K" from ten
 * thousand, in full below. `whole` drops the decimal ("$2M"), for the
 * narrowest phones. Rounded down, so the chip never shows more than there is.
 */
export function moneyShort(
  amount: number,
  whole = false,
): { key: FirstKey; params: TranslationParams } {
  if (amount < 10_000) return { key: 'hud.money.short', params: { amount: dollars(amount) } };
  if (amount < 1_000_000) {
    return { key: 'hud.money.thousands', params: { amount: Math.floor(amount / 1000) } };
  }
  const tenths = Math.floor(amount / 100_000);
  return {
    key: 'hud.money.millions',
    params: {
      amount:
        whole || tenths % 10 === 0 ? String(Math.floor(tenths / 10)) : (tenths / 10).toFixed(1),
    },
  };
}

/** The speeds in the play bar's order: paused, then 1×, 2× and 4×. */
export const SPEEDS: readonly SimSpeed[] = [0, 1, 2, 4];

/** One speed slower or faster (the [ and ] keys); it stops at either end. */
export function stepSpeed(speed: SimSpeed, by: -1 | 1): SimSpeed {
  const at = SPEEDS.indexOf(speed) + by;
  return SPEEDS[Math.min(SPEEDS.length - 1, Math.max(0, at))]!;
}

/** Stars as text: one filled star per goal met, then empty ones. */
export function starText(met: number, total: number): string {
  return '★'.repeat(met) + '☆'.repeat(Math.max(0, total - met));
}

export function goalsMet(status: Pick<RunStatusEvent, 'goals'>): number {
  return status.goals.filter((goal) => goal.met).length;
}

/** How a goal stands, as a translation key and its values; null while there is nothing to show. */
export function goalFigure(
  goal: Goal,
  progress: GoalProgress | undefined,
): { key: FirstKey; params: TranslationParams } | null {
  const value = progress?.value;
  if (value === undefined) return null;
  switch (goal.kind) {
    case 'max_trip_delay_share':
      return { key: 'goal.figure.share', params: { percent: Math.round(value * 100) } };
    case 'max_average_trip_time_s':
    case 'max_emergency_response_s':
      return { key: 'goal.figure.seconds', params: { seconds: Math.round(value) } };
    case 'max_gridlock':
      return { key: 'goal.figure.gridlock', params: { percent: meterPercent(value) } };
    case 'max_spend':
      return { key: 'goal.figure.spend', params: { amount: dollars(value) } };
    case 'no_crashes':
      return { key: 'goal.figure.crashes', params: { count: value } };
  }
}

/** What a level's brief and HUD need to know of its scenario. */
export interface LevelInfo {
  titleKey: string;
  briefKey: string;
  goals: Goal[];
  budget: number | undefined;
  /** The time of day the run starts at, and a rewind goes back to. */
  startTimeS: number;
}

/** The goal a wide HUD names beside the stars: the first one not met, or the first. */
export function goalInView(
  level: Pick<LevelInfo, 'goals'>,
  run: Pick<RunStatusEvent, 'goals'> | null,
): { number: number; goal: Goal } | null {
  const { goals } = level;
  if (goals.length === 0) return null;
  const unmet = goals.findIndex((goal) => !run?.goals.find((entry) => entry.id === goal.id)?.met);
  const at = unmet < 0 ? 0 : unmet;
  return { number: at + 1, goal: goals[at]! };
}
