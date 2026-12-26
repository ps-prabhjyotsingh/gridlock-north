import { SIM_TICK_HZ, type Edit, type Goal, type GoalProgress } from '@gridlock/contracts';
import type { TripRecord } from './demand';

// Where a run stands (A28, contract C15): the gridlock meter, the goals and
// the money. All of it is read from the run after the fact, in whole steps of
// + − × ÷, so it is the same in every browser and can't change how cars
// drive. The numbers are first settings, tuned on the test level.

/** A car's smoothed speed when it sets off, m/s: well clear of stuck. */
export const PACE_START = 8;
/** Each tick a car's smoothed speed moves this share of the way to its speed: about a minute's memory. */
export const PACE_GAIN = 1 / 600;
/**
 * A car is stuck while its smoothed speed is under this, m/s. Standing still
 * from 50 km/h takes about two and a half minutes to get there, so a long red
 * light doesn't count; a queue that only creeps does.
 */
export const STUCK_PACE = 1;

/** The meter moves once a sim second. */
export const METER_EVERY_TICKS = SIM_TICK_HZ;
/** With fewer cars out than this, the stuck share is taken of this many: three stuck cars at night are no gridlock. */
export const METER_MIN_CARS = 50;
/**
 * The meter holds steady with this share of the cars stuck: it fills above
 * it and drains below. On the test town at its busiest, an untouched rush
 * hour has 10 to 25% of its cars stuck from halfway on; with the crossing in
 * the middle widened, about 3%.
 */
export const METER_STEADY_SHARE = 0.08;
/** Sim seconds to fill from empty with every car stuck; a smaller share fills in proportion. */
export const METER_FILL_S = 30;
/** Sim seconds to drain from full with no car stuck. */
export const METER_DRAIN_S = 60;

/** The gridlock meter a sim second later, with `stuck` of `cars` cars stuck. */
export function meterAfter(meter: number, stuck: number, cars: number): number {
  const share = stuck / Math.max(cars, METER_MIN_CARS);
  const change =
    share > METER_STEADY_SHARE
      ? (share - METER_STEADY_SHARE) / (1 - METER_STEADY_SHARE) / METER_FILL_S
      : (share - METER_STEADY_SHARE) / METER_STEADY_SHARE / METER_DRAIN_S;
  return Math.min(1, Math.max(0, meter + change));
}

/**
 * What a signal costs a car that arrives at a random moment, given its
 * movement's cycle as stretches of green and not-green (in order, any unit of
 * time): the share of arrivals that meet a red, and the average wait over
 * all arrivals. Each red stretch `r` is met with chance `r / C` and waited
 * out for `r / 2` on average, so the wait is `Σ r² / 2C`: two short reds cost
 * less than one long one of the same total. Stretches of the same colour
 * that touch (also across the end of the cycle) count as one.
 */
export function redCost(cycle: readonly { green: boolean; time: number }[]): {
  share: number;
  wait: number;
} {
  const total = cycle.reduce((sum, stretch) => sum + stretch.time, 0);
  if (total <= 0) return { share: 0, wait: 0 };
  const firstGreen = cycle.findIndex((stretch) => stretch.green && stretch.time > 0);
  // Never green: it can only wait out the whole cycle.
  if (firstGreen < 0) return { share: 1, wait: total / 2 };
  let red = 0;
  let squares = 0;
  let run = 0;
  // Start at a green, so a red that wraps round the end of the cycle is one stretch.
  for (let k = 1; k <= cycle.length; k++) {
    const stretch = cycle[(firstGreen + k) % cycle.length]!;
    if (!stretch.green) {
      run += stretch.time;
      continue;
    }
    red += run;
    squares += run * run;
    run = 0;
  }
  return { share: red / total, wait: squares / (2 * total) };
}

/** What the goals are judged on. */
export interface RunFigures {
  /** Trips counted, their driving time and their time on empty roads, in sim seconds. */
  trips: { count: number; driveS: number; emptyRoadS: number };
  /** The highest the gridlock meter has been since the run's start time. */
  peakGridlock: number;
  spent: number;
  /** Crashes since the run's start time. */
  crashes: number;
}

/**
 * The trips the trip goals count (C15): those that arrived after the run's
 * start time; cars still driving that are already running late (past their
 * empty-road time), with their time so far, or a jam that lets nobody arrive
 * would pass; and trips an edit cancelled (their road removed, or no way
 * left to where they were going), as they stood then, or removing a road
 * would erase a late car. Trips cancelled by a crash or a breakdown are left
 * out.
 */
export function tripFigures(
  trips: readonly TripRecord[],
  startTick: number,
  tick: number,
): RunFigures['trips'] {
  let count = 0;
  let ticks = 0;
  let emptyRoadS = 0;
  for (const trip of trips) {
    if (trip.departTick < 0) continue;
    const unfinished = trip.status === 'driving' || (trip.status === 'cancelled' && !trip.towed);
    if (trip.status !== 'arrived' && !unfinished) continue;
    const end = trip.status === 'driving' ? tick : trip.endTick;
    if (end <= startTick) continue;
    const took = end - trip.departTick;
    if (unfinished && took <= trip.freeFlowS * SIM_TICK_HZ) continue;
    count++;
    ticks += took;
    emptyRoadS += trip.freeFlowS;
  }
  return { count, driveS: ticks / SIM_TICK_HZ, emptyRoadS };
}

const rounded = (value: number, places: number): number => Math.round(value * places) / places;

/**
 * How one goal stands. The figure is rounded as the app shows it, and the
 * goal is judged on the rounded figure, so "0.5" against a target of 0.5 is
 * always met.
 */
export function goalProgress(goal: Goal, figures: RunFigures): GoalProgress {
  const { id } = goal;
  const judged = (value: number, target: number): GoalProgress => ({
    id,
    value,
    met: value <= target,
  });
  switch (goal.kind) {
    case 'max_trip_delay_share': {
      const { count, driveS, emptyRoadS } = figures.trips;
      if (count === 0 || emptyRoadS <= 0) return { id, met: false };
      return judged(rounded(driveS / emptyRoadS - 1, 1000), goal.target);
    }
    case 'max_average_trip_time_s': {
      const { count, driveS } = figures.trips;
      if (count === 0) return { id, met: false };
      return judged(rounded(driveS / count, 10), goal.target);
    }
    case 'max_gridlock':
      return judged(rounded(figures.peakGridlock, 1000), goal.target);
    case 'max_spend':
      return judged(figures.spent, goal.target);
    case 'no_crashes':
      return judged(figures.crashes, 0);
    case 'max_emergency_response_s':
      // No emergency vehicles until A19: no call has been answered, late or not.
      return { id, met: true };
  }
}

/**
 * A value as text with every object's keys in order: two values give the
 * same text exactly when they are deeply equal, however they were built.
 * Close to JSON, but exact where JSON is not: a key present with `undefined`
 * (`"k":undefined`) differs from a key left out, and `-0` from `0`, as they
 * do once a batch has crossed to the worker.
 */
export function canonical(value: unknown): string {
  if (value === undefined) return 'undefined';
  if (typeof value === 'number') return Object.is(value, -0) ? '-0' : String(value);
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const keys = Object.keys(value).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const record = value as Record<string, unknown>;
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`).join(',')}}`;
}

interface Entry {
  /**
   * The batch and the batch that undoes it, each as its canonical JSON: two
   * batches match exactly when their texts are equal, as the contract's deep
   * equality asks (a hash could, however rarely, take one batch for another
   * and misprice it). A batch's text is a few hundred bytes; a level's worth
   * of them is small.
   */
  edits: string;
  inverse: string;
  cost: number;
}

/**
 * The money spent on a level, with exact undo and redo (C15): a batch that
 * is the inverse of the batch before it gives back exactly what that batch
 * cost, and redoing it charges the same again. It outlives a rewind, as the
 * edits do.
 *
 * Every batch still done is remembered, however many there are (the
 * contract asks for at least the last 500). That is what lets a level's saved
 * edits be played again to the same money: the batches still done, applied in
 * order to the level as shipped, are each priced by the table exactly as they
 * were the first time (apps/web's level save keeps that list).
 */
export class Ledger {
  /** Dollars spent on edits so far, refunds taken off. */
  spent = 0;
  private done: Entry[] = [];
  private undone: Entry[] = [];

  /** What a batch costs now: `priced` by the table, unless it undoes or redoes the batch before it. */
  cost(edits: readonly Edit[], priced: number): number {
    const key = canonical(edits);
    const last = this.done.at(-1);
    if (last?.inverse === key) return last.cost === 0 ? 0 : -last.cost;
    const next = this.undone.at(-1);
    return next?.edits === key ? next.cost : priced;
  }

  /** Note a batch as applied for `cost`, with the batch that undoes it. */
  record(edits: readonly Edit[], inverse: readonly Edit[], cost: number): void {
    const key = canonical(edits);
    const last = this.done.at(-1);
    if (last?.inverse === key) {
      this.done.pop();
      this.undone.push(last);
    } else {
      if (this.undone.at(-1)?.edits === key) this.undone.pop();
      else this.undone = [];
      this.done.push({ edits: key, inverse: canonical(inverse), cost });
    }
    this.spent += cost;
  }
}
