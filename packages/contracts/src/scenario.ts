import { z } from 'zod';
import { IdSchema } from './common';
import { LandUseSchema, LaneGraphSchema } from './lane-graph';
import { RoadNetworkSchema } from './network';
import { DAY_S } from './protocol-constants';

// Time has two scales. Cars always move in sim time (real time at 1×), so trip,
// wait and response times are real driving time. The game clock shows the time
// of day and runs `clockScale` times faster. It places things in the day (a
// run's start and end, when trips start) but never measures a trip or a wait.

export const GameModeSchema = z.enum(['campaign', 'infinite', 'casual']);

/** The M0 spike map: a regular grid of signalised intersections. */
export const SpikeGridParamsSchema = z.object({
  columns: z.number().int().min(2).max(16),
  rows: z.number().int().min(2).max(16),
  blockLengthM: z.number().min(60).max(400),
});

/** Where a scenario's map comes from. M3 adds the town generator as another kind. */
export const MapSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('inline'), laneGraph: LaneGraphSchema }),
  z.object({ kind: z.literal('spike-grid'), params: SpikeGridParamsSchema }),
  /**
   * A curated real Ontario neighbourhood, by its `RealMap` file's id (C16).
   * The file holds scenery the worker has no use for, so the app loads it and
   * sends the worker its road network, as a `network` map.
   */
  z.object({ kind: z.literal('curated'), mapId: IdSchema }),
  /** An editable road network; the worker derives the lane graph from it (M1). */
  z.object({ kind: z.literal('network'), network: RoadNetworkSchema }),
]);

/** M0 demand: a fixed fleet driving at random. */
export const FixedFleetDemandSchema = z.object({
  kind: z.literal('fixed_fleet'),
  agents: z.number().int().min(0).max(5000),
});

/** Why a trip is made; stats and labels group trips by it. `delivery` is for vans and trucks (M2). */
export const TripPurposeSchema = z.enum(['commute', 'errand', 'school', 'delivery']);

/**
 * How a trip travels (M2). Vans go anywhere and double-park briefly at their
 * destination; trucks prefer arterials and collectors and avoid truck bans;
 * walkers use sidewalks and crossings (decisions 9 and 12).
 */
export const TripModeSchema = z.enum(['car', 'van', 'truck', 'walk']);

/** The zones at one end of a trip flow, and the zone figure that sizes them. */
export const TripEndSchema = z.object({
  landUses: z.array(LandUseSchema).min(1),
  size: z.enum(['population', 'jobs']),
});

/** A point on a daily profile: [seconds since midnight on the game clock, relative rate]. */
export const DayProfilePointSchema = z.tuple([
  z.number().int().min(0).max(DAY_S),
  z.number().nonnegative(),
]);

/**
 * When trips start through the day: a piecewise-linear rate between the
 * points, zero outside them. Only its shape matters; the worker scales it so
 * the day's total matches the flow's `tripsPerDay`. M1 repeats it every day;
 * weekends get their own pattern in M3.
 */
export const DayProfileSchema = z
  .array(DayProfilePointSchema)
  .min(2)
  .max(48)
  .superRefine((points, ctx) => {
    points.forEach(([timeS], i) => {
      if (i > 0 && timeS <= points[i - 1]![0]) {
        ctx.addIssue({ code: 'custom', path: [i, 0], message: 'Times must increase' });
      }
    });
    if (points.every(([, rate]) => rate === 0)) {
      ctx.addIssue({ code: 'custom', path: [], message: 'A profile needs a rate above zero' });
    }
  });

/**
 * One stream of trips, such as morning commutes. Every zone whose land use is
 * in `from` produces trips in proportion to its size. Each trip picks a
 * destination zone from `to` by a gravity model: a zone's weight is its size
 * divided by 1 + (d / decayM)², where d is the straight-line distance between
 * the two zones' centroids, so a zone `decayM` away counts half as much as one
 * next door. A trip never ends in the zone it started from.
 */
export const TripFlowSchema = z.object({
  purpose: TripPurposeSchema,
  from: TripEndSchema,
  to: TripEndSchema,
  /**
   * Real-world trips per unit of the origin zone's size per day, such as 0.45
   * commutes per resident. The worker starts `tripsPerDay × busyness ÷
   * clockScale` of them, so each car stands for `clockScale` real trips and
   * the cars out at once match a real town of this size at any clock speed.
   */
  tripsPerDay: z.number().nonnegative().max(10),
  profile: DayProfileSchema,
  decayM: z.number().positive().max(100_000),
  /**
   * Makes each trip a round trip, as for school drop-offs: the car waits off
   * the road at the destination for this many sim seconds, then drives back to
   * the zone it came from. Omitted: the car disappears on arrival.
   */
  returnAfterS: z.number().nonnegative().max(1800).optional(),
  /** Omitted: `car`. */
  mode: TripModeSchema.optional(),
  /**
   * Destinations farther than this, in straight-line metres, are never
   * picked, as for short walks of a few blocks. Omitted: no limit.
   */
  maxDistanceM: z.number().positive().max(100_000).optional(),
});

/** M1 demand: trips generated from zones by time of day. */
export const TripsDemandSchema = z.object({
  kind: z.literal('trips'),
  flows: z.array(TripFlowSchema).min(1).max(32),
  /**
   * Multiplies every flow's rate, so a level can be busier (or quieter) than a
   * real town of its size. Omitted: 1, which Real Ontario maps keep.
   */
  busyness: z.number().positive().max(10).optional(),
  /**
   * Most cars on the road at once, a safety limit; trips that can't start wait
   * at their zone in order. Omitted: 5,000.
   */
  maxAgents: z.number().int().min(1).max(5000).optional(),
});

export const DemandSchema = z.discriminatedUnion('kind', [
  FixedFleetDemandSchema,
  TripsDemandSchema,
]);

/**
 * A level's difficulty. The sim maps it to the share of drivers who are
 * chaos drivers: 3%, 6% and 10% (decision 5), from one table tuned in
 * playtests.
 */
export const DifficultySchema = z.enum(['easy', 'normal', 'hard']);

/** The six chaos driver types, in the order of the frame's `ChaosType` values 1–6. */
export const ChaosTypeNameSchema = z.enum([
  'speeder',
  'lane_weaver',
  'red_light_runner',
  'distracted',
  'blocker',
  'breakdown',
]);

/** A level's own chaos settings, on top of its difficulty. */
export const ChaosSettingsSchema = z.object({
  /**
   * Share of drivers (cars, vans and trucks) who are chaos drivers, from 0
   * to 0.5. Omitted: the difficulty's share.
   */
  share: z.number().min(0).max(0.5).optional(),
  /**
   * How often each type is picked, relative to the others. Types left out
   * weigh 1; a weight of 0 turns a type off. At least one type must weigh
   * more than 0.
   */
  typeWeights: z
    .partialRecord(ChaosTypeNameSchema, z.number().nonnegative().max(100))
    .refine(
      (weights) => ChaosTypeNameSchema.options.some((type) => (weights[type] ?? 1) > 0),
      'At least one chaos type must weigh more than 0',
    )
    .optional(),
});

/**
 * Random emergency calls from buildings (decision 7), on top of the calls
 * crashes make. Rates are per game hour for the whole map; each call is one
 * real call, so rates aren't divided by `clockScale` as trips are.
 */
export const EmergencyCallsSchema = z.object({
  /** Medical calls: each sends an ambulance from a hospital. Spread over zones by population and jobs. */
  medicalPerHour: z.number().nonnegative().max(60),
  /**
   * Fire calls: each sends a fire truck from a fire station, which closes
   * the curb lane at the building for about 5 game minutes (decision 17).
   */
  firePerHour: z.number().nonnegative().max(60),
});

const goalFields = {
  id: IdSchema,
  /** Translation key for the goal's plain-language text. */
  labelKey: z.string().min(1),
};

/**
 * One goal of a level: what it judges (`kind`) and the figure it must stay
 * within (`target`, for every kind but `no_crashes`). `GoalProgress.value`
 * is the figure as it stands, in the same unit.
 *
 * The two trip goals count the same trips:
 * - a trip that arrived after the run's start time, with its driving time;
 * - a car still driving, once it is running late (past its empty-road time),
 *   with its time so far, so a jam that lets nobody arrive can't pass;
 * - a trip the player cancelled by removing its road, as it stood then: with
 *   its time so far if it was running late, so removing a road can't erase
 *   a late car;
 * - not a trip cancelled by a crash or a breakdown.
 */
export const GoalSchema = z.discriminatedUnion('kind', [
  /**
   * The average driving time of those trips is at most `target` sim seconds
   * (real driving time, never game-clock time). M3 retires it for the share
   * below, which is what players see.
   */
  z.object({
    ...goalFields,
    kind: z.literal('max_average_trip_time_s'),
    target: z.number().positive(),
  }),
  /**
   * Those trips took, added together, at most `target` longer than their
   * empty-road times added together, as a share: 0.5 is "traffic adds no
   * more than half" (C15). A trip's empty-road time is
   * `InspectedTrip.emptyRoadS`.
   */
  z.object({
    ...goalFields,
    kind: z.literal('max_trip_delay_share'),
    target: z.number().nonnegative(),
  }),
  /** No crash since the run's start time. */
  z.object({ ...goalFields, kind: z.literal('no_crashes') }),
  /** Every emergency response takes at most `target` sim seconds. */
  z.object({
    ...goalFields,
    kind: z.literal('max_emergency_response_s'),
    target: z.number().positive(),
  }),
  /** The gridlock meter never passes `target`: 0.5 is "never past half" (C15). */
  z.object({
    ...goalFields,
    kind: z.literal('max_gridlock'),
    target: z.number().min(0).max(1),
  }),
  /** The money spent on edits, refunds taken off, is at most `target` dollars (C15). */
  z.object({
    ...goalFields,
    kind: z.literal('max_spend'),
    target: z.number().nonnegative(),
  }),
]);

export const ScenarioSchema = z.object({
  version: z.literal(1),
  id: IdSchema,
  /** Translation key; player-facing text lives in the translation file. */
  titleKey: z.string().min(1),
  mode: GameModeSchema,
  map: MapSourceSchema,
  rulesPackId: z.string().min(1),
  /** Seeds every random choice in a run; same seed and edits give the same run. */
  seed: z.number().int().min(0).max(0xffffffff),
  demand: DemandSchema,
  /** On the game clock, in seconds since Monday 00:00. */
  startTimeS: z
    .number()
    .int()
    .min(0)
    .max(7 * DAY_S),
  /**
   * Run length on the game clock, in seconds (7:00 to 9:30 is 9,000), so a run
   * ends at the clock time it names whatever the clock speed; omitted when the
   * run has no fixed length (Infinite).
   */
  durationS: z.number().int().positive().optional(),
  /**
   * Game-clock seconds per sim second. The clock and trip demand run this
   * much faster than the cars: 15 is about 4 real minutes per game hour at 1×.
   * Omitted: 1, the clock keeps sim time.
   */
  clockScale: z.number().min(1).max(120).optional(),
  /** Starting money in dollars; omitted means unlimited (Casual). */
  budget: z.number().nonnegative().optional(),
  /** Omitted: `normal`. */
  difficulty: DifficultySchema.optional(),
  /** Omitted: the difficulty's chaos share, every type weighing the same. */
  chaos: ChaosSettingsSchema.optional(),
  /** Omitted: no random calls; crashes still call for help. */
  emergencyCalls: EmergencyCallsSchema.optional(),
  goals: z.array(GoalSchema).max(3),
});

export type GameMode = z.infer<typeof GameModeSchema>;
export type SpikeGridParams = z.infer<typeof SpikeGridParamsSchema>;
export type MapSource = z.infer<typeof MapSourceSchema>;
export type FixedFleetDemand = z.infer<typeof FixedFleetDemandSchema>;
export type TripPurpose = z.infer<typeof TripPurposeSchema>;
export type TripMode = z.infer<typeof TripModeSchema>;
export type Difficulty = z.infer<typeof DifficultySchema>;
export type ChaosTypeName = z.infer<typeof ChaosTypeNameSchema>;
export type ChaosSettings = z.infer<typeof ChaosSettingsSchema>;
export type EmergencyCalls = z.infer<typeof EmergencyCallsSchema>;
export type TripEnd = z.infer<typeof TripEndSchema>;
export type DayProfilePoint = z.infer<typeof DayProfilePointSchema>;
export type DayProfile = z.infer<typeof DayProfileSchema>;
export type TripFlow = z.infer<typeof TripFlowSchema>;
export type TripsDemand = z.infer<typeof TripsDemandSchema>;
export type Demand = z.infer<typeof DemandSchema>;
export type Goal = z.infer<typeof GoalSchema>;
export type Scenario = z.infer<typeof ScenarioSchema>;
