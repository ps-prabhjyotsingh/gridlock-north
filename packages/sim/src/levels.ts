import type { Scenario, TripsDemand } from '@gridlock/contracts';
import { onWeekdayDemand } from './default-demand';
import { G1_DEFAULT_SEED, g1TownNetwork } from './g1-town';

// The first level (A29), for the private playtest: a generated town with a
// flaw the player can find and fix, which is lost if they do nothing.
//
// Elmvale is the test town with 60% more people than its roads were laid
// out for, and its two arterials, King St and Main St, built with one lane
// each way. Measured on this seed, with the money and goals below:
//
// - Untouched, traffic backs up from King & Main (about 700 cars out at the
//   worst); the gridlock meter passes half at 8:54 and fills at 9:16, thirteen
//   minutes before the end.
// - A second lane each way on the four blocks at King & Main ($700,000) gets
//   the town to 9:30 with two stars (gridlock and spending; trips miss, at 85%).
// - A second lane along all of King St ($1,400,000) earns all three.
// - The same $700,000 on Main St south of King still loses the town at 9:17:
//   where the money goes matters.
// - With 3% chaos drivers, there are four near-misses, the first at
//   7:20, and two breakdowns from 8:56, for the incident list and Gus.
//
// The numbers are in the tests; retune them together when the sim changes.

/** 60% more residents than the test town's 75 a block. */
const PEOPLE_PER_BLOCK = 121;
/** The schema's most, on top of the extra residents: about 700 cars out at the peak, untouched. */
const BUSYNESS = 10;

export const ELMVALE_RUSH_ID = 'elmvale-rush';
/** Share of Elmvale's drivers who are chaos drivers. */
export const ELMVALE_CHAOS_SHARE = 0.03;

/** Elmvale's morning rush, 7:00 to 9:30 at 15×: ten minutes at 1×. */
export function elmvaleRushScenario(): Scenario & { demand: TripsDemand } {
  return {
    version: 1,
    id: ELMVALE_RUSH_ID,
    titleKey: 'scenario.elmvaleRush.title',
    mode: 'campaign',
    map: {
      kind: 'network',
      network: g1TownNetwork({ peoplePerBlock: PEOPLE_PER_BLOCK, arterialLanes: 1 }),
    },
    rulesPackId: 'ON-v1',
    seed: G1_DEFAULT_SEED,
    demand: { ...onWeekdayDemand(), busyness: BUSYNESS },
    startTimeS: 7 * 3600,
    durationS: 9000,
    clockScale: 15,
    budget: 2_500_000,
    // A few chaos drivers, so the rush has incidents (breakdowns, in the
    // second half) for Gus to report: 3%, half of normal difficulty's share
    // (decision 5). At 4% and up a breakdown on King St pushes its gridlock
    // past half and costs the best fix its third star.
    chaos: { share: ELMVALE_CHAOS_SHARE },
    goals: [
      // "Traffic adds no more than 80% to trips." The two fixes above come
      // in at 85% and 71%; untouched, it is over 100% when the town locks up.
      {
        id: 'trips',
        kind: 'max_trip_delay_share',
        target: 0.8,
        labelKey: 'goal.elmvaleRush.trips',
      },
      // "Gridlock never passes half."
      { id: 'calm', kind: 'max_gridlock', target: 0.5, labelKey: 'goal.elmvaleRush.calm' },
      // "Spend $1.5 million or less."
      { id: 'thrift', kind: 'max_spend', target: 1_500_000, labelKey: 'goal.elmvaleRush.thrift' },
    ],
  };
}
