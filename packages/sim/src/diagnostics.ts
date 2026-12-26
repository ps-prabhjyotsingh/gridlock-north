import type { AgentActivity, AgentReason, JunctionCause } from '@gridlock/contracts';

// Junction diagnostics (A27, contract C12): what the sim can say for certain
// about why a junction is stuck, for the corner card, the hint pins and
// tap-for-details. Everything here is read from the driving state after the
// fact; none of it feeds back into how cars drive, so it can't change a run.
// The thresholds are first guesses, to be tuned in playtests.

/**
 * Why a car's gate at the junction ahead is closed this tick: what `mayEnter`
 * stopped at. `none` when the gate is open, or the car isn't deciding yet.
 */
export const Held = {
  none: 0,
  /** An amber it can stop for, or a red. */
  redLight: 1,
  /** A stop sign it hasn't yet stopped at. */
  stopSign: 2,
  /** A left turn waiting for oncoming traffic. */
  oncoming: 3,
  /** No signs: a car on its right, or one that got there first. */
  carOnRight: 4,
  /** Traffic with right of way: the road that keeps going, a roundabout's ring, a car in its path. */
  crossTraffic: 5,
  /** A stop sign it has stopped at, waiting its turn. */
  turn: 6,
  /** No room past the junction. */
  noRoom: 7,
} as const;

/** What tap-for-details says about a held car. */
export const HELD_ACTIVITY: readonly [AgentActivity, AgentReason][] = [
  ['driving', 'traffic_ahead'],
  ['waiting_at_signal', 'red_light'],
  ['waiting_at_stop', 'stop_sign'],
  ['giving_way', 'oncoming_traffic'],
  ['giving_way', 'car_on_right'],
  ['giving_way', 'cross_traffic'],
  ['waiting_at_stop', 'stop_sign'],
  ['queued', 'junction_full'],
];

/** A car on an approach slower than this is in the queue, m/s. */
export const QUEUE_SPEED = 2;

/**
 * A cause counts over about the last 30 sim seconds (six 5 s refreshes). It
 * is named only when it held for a good part of that time and is still going
 * on (seen within the last 5 to 10 s). All in ticks.
 *
 * Waits are sim seconds, which are real driving seconds: the game clock's
 * speed doesn't stretch them (20 s at a red is 20 s, not five clock minutes).
 */
/**
 * Left turns starved: the front car of a left-turn lane, on green, waited
 * this long for oncoming traffic that was moving (oncoming cars that are
 * themselves held up aren't a lack of gaps), and the turn lane overflowed:
 * in the window, OVERFLOW_CARS or more cars in the lane beside it gave up
 * signalling to get in and missed their turn, when it had no room for one
 * more. (A car can't wait in the through lane for the bay. One that signals
 * and does get in is not counted.) A left turn from a
 * lane it shares with other movements is never named: there is no turn lane
 * to overflow, and the card's sentence would be false.
 */
export const STARVED_TICKS = 150;
export const OVERFLOW_CARS = 1;
/** Spillback: the front car had its turn but no room past the junction this long. */
export const SPILL_TICKS = 100;
/** The queue past the junction starts within this of the next junction's line, m. */
export const SPILL_QUEUE_HEAD_M = 15;
/**
 * Long red: the front car waited this long at red while another road had a
 * green that nobody was crossing on (an all-red interval doesn't count)...
 */
export const WASTED_RED_TICKS = 120;
/** ...and the cars that left the approach waited at least this long for their green, on average, s... */
export const LONG_RED_WAIT_S = 20;
/** ...with at least this many of them to average: one stray car proves nothing. */
export const LONG_RED_MIN_CARS = 3;

/** At most this many junctions are flagged at once (the contract's MAX_HINT_PINS; a test keeps them equal). */
export const MAX_PINS = 3;
/** A queued car within this of the one ahead is waiting behind it, m. */
export const QUEUE_GAP_M = 15;
/** How far up a queue tap-for-details looks for the wreck or breakdown holding it up, in cars. */
export const QUEUE_LOOK_CARS = 40;
/** A junction gets a hint pin with this many cars queued, or this long an average wait on an approach... */
export const BUSY_QUEUED = 6;
export const BUSY_WAIT_S = 30;
/** ...and keeps it until it falls below these. */
export const CALM_QUEUED = 3;
export const CALM_WAIT_S = 15;

/** One approach lane's figures over the window. */
export interface ApproachStats {
  roadId: string;
  /** Cars in the queue now. */
  queued: number;
  /** Mean wait of the cars that left in the window, s; -1 when none did. */
  waitS: number;
  /**
   * The mean wait for the green (time queued while the lane's front car was
   * held at red), s: of the cars that left in the window or of the cars
   * queued now, whichever is longer; -1 with fewer than LONG_RED_MIN_CARS of
   * either.
   */
  redWaitS: number;
  /** The three tick counts are 0 unless the thing is still going on. */
  starvedTicks: number;
  /** Whether the lane is for left turns only and overflowed in the window (see STARVED_TICKS). */
  starvedBlocks: boolean;
  spillTicks: number;
  /** The junction the queue past this one comes from; null when that isn't certain. */
  spillFromNodeId: string | null;
  wastedRedTicks: number;
}

/**
 * The one cause the sim can name for a junction, or null. A queue spilling
 * back from elsewhere comes first: nothing done at this junction would fix
 * it. Then starved left turns, then a red longer than its traffic needs.
 * Within a kind, the approach where it held longest; ties go to the first.
 */
export function junctionCause(approaches: readonly ApproachStats[]): JunctionCause | null {
  let spill: ApproachStats | null = null;
  let starved: ApproachStats | null = null;
  let red: ApproachStats | null = null;
  for (const a of approaches) {
    if (
      a.spillTicks >= SPILL_TICKS &&
      a.spillFromNodeId !== null &&
      a.spillTicks > (spill?.spillTicks ?? 0)
    ) {
      spill = a;
    }
    if (
      a.starvedTicks >= STARVED_TICKS &&
      a.starvedBlocks &&
      a.starvedTicks > (starved?.starvedTicks ?? 0)
    ) {
      starved = a;
    }
    if (
      a.wastedRedTicks >= WASTED_RED_TICKS &&
      a.redWaitS >= LONG_RED_WAIT_S &&
      a.wastedRedTicks > (red?.wastedRedTicks ?? 0)
    ) {
      red = a;
    }
  }
  if (spill) return { kind: 'spillback', fromNodeId: spill.spillFromNodeId! };
  if (starved) return { kind: 'leftTurnStarved', roadId: starved.roadId };
  if (red) return { kind: 'longRed', roadId: red.roadId, waitS: Math.round(red.redWaitS) };
  return null;
}

/** How bad a junction is, for ranking pins: its queue, plus its longest average wait. */
export function junctionScore(approaches: readonly ApproachStats[]): number {
  let queued = 0;
  let wait = 0;
  for (const a of approaches) {
    queued += a.queued;
    if (a.waitS > wait) wait = a.waitS;
  }
  return queued + wait / 5;
}

/** Whether a junction is busy enough for a pin; a pinned one stays until it calms down. */
export function isBusy(approaches: readonly ApproachStats[], pinned: boolean): boolean {
  let queued = 0;
  let wait = 0;
  for (const a of approaches) {
    queued += a.queued;
    if (a.waitS > wait) wait = a.waitS;
  }
  return pinned
    ? queued >= CALM_QUEUED || wait >= CALM_WAIT_S
    : queued >= BUSY_QUEUED || wait >= BUSY_WAIT_S;
}
