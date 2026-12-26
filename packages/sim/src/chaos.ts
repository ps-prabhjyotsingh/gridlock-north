import {
  ChaosType,
  ChaosTypeNameSchema,
  type Difficulty,
  type Scenario,
} from '@gridlock/contracts';
import type { IdmParams } from './idm';

// Chaos drivers (A16): a share of drivers who take risky moves at some of
// their chances (decision 27). Who is a chaos driver, and every chance they
// take, comes from that driver's own keyed numbers (see `keyedRandom`), apart
// from every other draw: turning chaos on never shifts the other random draws
// (decision 29), and a replay with edits meets the same chaos drivers.
// Numbers are first guesses, tuned in playtests.

/** Share of drivers who are chaos drivers, by difficulty (decision 5). */
export const CHAOS_SHARE_BY_DIFFICULTY: Readonly<Record<Difficulty, number>> = {
  easy: 0.03,
  normal: 0.06,
  hard: 0.1,
};

/**
 * Whether a scenario that names no chaos share gets its difficulty's: on
 * since tow trucks came (A19, decision 28), so a scenario with no difficulty
 * gets Normal's 6%. A scenario that must stay calm says `chaos.share: 0`.
 */
export const CHAOS_ON_BY_DEFAULT = true;

/** Mixed into the run's seed for chaos draws, to keep them apart from every other draw. */
export const CHAOS_SEED_SALT = 0x9e3779b9;

/** Speeders want this share of the limit (open road; queues slow them like anyone)... */
export const SPEEDER_DESIRED_MIN = 1.25;
export const SPEEDER_DESIRED_MAX = 1.45;
/**
 * ...keep this share of the usual time gap, pull away harder, and brake late
 * and hard: IDM's comfortable braking scaled up, so they leave it later.
 */
const SPEEDER_HEADWAY_SHARE = 0.6;
const SPEEDER_ACCEL_SHARE = 1.4;
const SPEEDER_BRAKE_SHARE = 2;

/**
 * Lane weavers are impatient: they want a little over the limit, need this
 * much less gain than other drivers to move over, in either direction, m/s²,
 * and ignore the cars behind (no politeness).
 */
export const WEAVER_DESIRED_MIN = 1.1;
export const WEAVER_DESIRED_MAX = 1.25;
export const WEAVER_EAGERNESS = 0.3;
/**
 * Braking they accept from the car they cut in front of, m/s²: more than an
 * emergency stop (A17's NEAR_MISS_BRAKE), so a cut-in can cause a near-miss.
 */
export const WEAVER_BEHIND_BRAKE = 6;

/** A red-light runner decides once per light, and runs about one in three (decision 27)... */
export const RUN_SHARE = 1 / 3;
/**
 * ...on amber, or this many ticks into the red: well past the all-red, so it
 * can meet cross traffic already committed to the junction (decision 2).
 */
export const RUN_RED_TICKS = 100;

/** Distracted drivers look away every so often, for a spell, ticks. */
export const LOOK_AWAY_EVERY_MIN = 150;
export const LOOK_AWAY_EVERY_MAX = 400;
export const LOOK_AWAY_FOR_MIN = 15;
export const LOOK_AWAY_FOR_MAX = 35;
/**
 * Even looking away, a driver sees a car this many seconds of its speed
 * ahead (plus the stopping gap) and brakes, late. A red light it doesn't
 * see, so it may drift into the junction.
 */
export const LAST_MOMENT_S = 0.5;

/** A breakdown driver's car fails after this long on the road, ticks (1 to 5 sim minutes). */
export const BREAKDOWN_AFTER_MIN = 600;
export const BREAKDOWN_AFTER_MAX = 3000;
/** How hard a failing car slows to a stop, m/s². */
export const BREAKDOWN_DECEL = 3;
/**
 * Until tow trucks come (A19), a broken-down car leaves the road this many
 * game seconds after it fails, as if towed at once (decision 30).
 */
export const BREAKDOWN_CLEAR_GAME_S = 120;

/** An emote for a chaos move lasts this many ticks. */
export const CHAOS_EMOTE_TICKS = 30;
/** A speeder shows its emote above this share of the limit. */
export const SPEEDING_EMOTE_SHARE = 1.15;

/** How a run picks its chaos drivers. */
export interface ChaosSettings {
  /** Share of new drivers who are chaos drivers, 0 to 0.5. */
  share: number;
  /** Relative weight of each type, indexed by its `ChaosType` value; index 0 unused. */
  weights: readonly number[];
}

export const NO_CHAOS: ChaosSettings = { share: 0, weights: [0, 1, 1, 1, 1, 1, 1] };

/** The chaos a scenario asks for: its own share, else its difficulty's when chaos is on by default. */
export function chaosSettingsFor(scenario: Scenario): ChaosSettings {
  const fallback = CHAOS_ON_BY_DEFAULT
    ? CHAOS_SHARE_BY_DIFFICULTY[scenario.difficulty ?? 'normal']
    : 0;
  const weights = [
    0,
    ...ChaosTypeNameSchema.options.map((type) => scenario.chaos?.typeWeights?.[type] ?? 1),
  ];
  return { share: scenario.chaos?.share ?? fallback, weights };
}

/** IDM settings for a speeder, from the usual ones. */
export function speederIdm(idm: IdmParams): IdmParams {
  return {
    ...idm,
    timeHeadway: idm.timeHeadway * SPEEDER_HEADWAY_SHARE,
    maxAccel: idm.maxAccel * SPEEDER_ACCEL_SHARE,
    comfortDecel: idm.comfortDecel * SPEEDER_BRAKE_SHARE,
  };
}

/** Who is a chaos driver in a run, and of which type. */
export class ChaosDice {
  private readonly total: number;

  constructor(readonly settings: ChaosSettings) {
    this.total = settings.weights.reduce((sum, weight, type) => sum + (type > 0 ? weight : 0), 0);
  }

  /** Whether this run has chaos drivers at all; when not, nothing is drawn. */
  get on(): boolean {
    return this.settings.share > 0 && this.total > 0;
  }

  /**
   * The chaos type of a new driver, `ChaosType.none` for most, from two of
   * that driver's own random numbers in [0, 1): `one` says whether it is a
   * chaos driver, `which` its type.
   */
  pick(one: number, which: number): number {
    if (!this.on || one >= this.settings.share) return ChaosType.none;
    let roll = which * this.total;
    for (let type = 1; type < this.settings.weights.length; type++) {
      roll -= this.settings.weights[type]!;
      if (roll < 0) return type;
    }
    return this.settings.weights.length - 1;
  }
}
