import { z } from 'zod';
import { RoadClassSchema } from './lane-graph';

// A jurisdiction's road rules as data (C10). ON-v1 (Ontario) is the first pack,
// in content/rules/ON-v1.json; the sim reads every rule's parameters from it
// instead of code (A15). Adding a province means a new pack, not new sim code.
// Driver behaviour that isn't law (gap acceptance, reaction times, the chaos
// share) stays in the sim. The game has no fines, demerit points or school
// buses, so the pack carries none.

/**
 * The rules the game applies. Each appears exactly once in a pack's
 * `sources`, with its legal source and how the game applies it, for the HTA
 * review (M5) and the readable list (M4).
 */
export const RuleIdSchema = z.enum([
  'default_speed_limit',
  'school_zone',
  'community_safety_zone',
  'red_light',
  'amber_light',
  'right_on_red',
  'left_turn_yield',
  'uncontrolled_yield_right',
  'two_way_stop',
  'all_way_stop',
  'roundabout_yield',
  'crosswalk_yield',
  'crossover_yield',
  'school_crossing',
  'emergency_vehicle',
  'move_over',
  'truck_route',
  'no_parking_near_junction',
]);

const SecondOfDaySchema = z
  .number()
  .int()
  .min(0)
  .max(24 * 3600);

/** A span of the day on the game clock: [from, to) in seconds since midnight. */
const DayWindowSchema = z
  .tuple([SecondOfDaySchema, SecondOfDaySchema])
  .refine(([from, to]) => from < to, 'A window must end after it starts');

const RulesPackShape = z.object({
  /** For example `ON-v1`. */
  id: z.string().regex(/^[A-Z]{2}-v\d+$/),
  jurisdiction: z.string().min(1),
  /** Semver of the pack's data, for example `1.0.0`. */
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  drivingSide: z.enum(['right', 'left']),
  speedUnit: z.enum(['kmh', 'mph']),
  speed: z.object({
    defaultUrbanKmh: z.number().positive(),
    defaultRuralKmh: z.number().positive(),
    legalMinKmh: z.number().positive(),
    legalMaxKmh: z.number().positive(),
    stepKmh: z.number().positive(),
    /** The limits a school zone may take; the first is the zone tool's default. */
    schoolZoneKmh: z.array(z.number().positive()).min(1),
    /**
     * The limit a new road gets for its class, in the editor and for imported
     * roads with no limit tagged.
     */
    defaultByClassKmh: z.record(RoadClassSchema, z.number().positive()),
    /** When school zones apply, on school days (Monday to Friday). */
    schoolZoneTimes: z.array(DayWindowSchema).min(1).max(6),
  }),
  intersections: z.object({
    rightOnRed: z.enum(['allowed', 'banned', 'per_sign']),
    /** Where nothing controls a junction: the driver on the left yields to the one on the right. */
    uncontrolled: z.enum(['yield_to_right']),
    /** A left turn yields to oncoming traffic going straight or turning right. */
    leftTurn: z.enum(['yield_to_oncoming']),
    /** On amber, stop unless it can't be done safely. */
    amber: z.enum(['stop_if_safe']),
    allWayStop: z.enum(['first_to_stop_then_right']),
    roundabout: z.enum(['yield_to_circulating']),
  }),
  pedestrians: z.object({
    /** How much of the roadway must be clear before a driver may go. */
    crossoverYield: z.enum(['whole_roadway', 'own_half']),
    crosswalkYield: z.enum(['own_path', 'whole_roadway']),
    /** At a school crossing: stop while the guard is out, until everyone has crossed. */
    schoolCrossing: z.enum(['stop_until_clear']),
  }),
  specialVehicles: z.object({
    emergencyApproach: z.enum(['pull_right_and_stop']),
    moveOver: z.boolean(),
    /** Stopped vehicles with flashing lights that drivers slow down and move over for. */
    moveOverFor: z.array(z.enum(['ambulance', 'fire_truck', 'tow_truck', 'road_crew'])),
  }),
  parking: z.object({
    /** No curb spot within this many metres of a junction. */
    clearOfJunctionM: z.number().nonnegative(),
    /** No curb spot within this many metres of a crossover or school crossing. */
    clearOfCrossingM: z.number().nonnegative(),
  }),
  /** Where each rule comes from and how the game applies it, one entry per rule. */
  sources: z.array(
    z.object({
      rule: RuleIdSchema,
      /** For example `HTA s. 144(18)`, or the by-law it usually comes from. */
      citation: z.string().min(1),
      /** How the game applies it, in plain English, for the review; never shown to players. */
      summary: z.string().min(1),
      url: z.url().optional(),
    }),
  ),
});

type RulesPackShape = z.infer<typeof RulesPackShape>;

/**
 * Checks the shape alone can't express: every rule sourced once, a sane
 * speed range, and every limit the tools offer inside it and on its step.
 */
export const RulesPackSchema = RulesPackShape.superRefine((pack: RulesPackShape, ctx) => {
  const listed = new Set<string>();
  pack.sources.forEach((source, i) => {
    if (listed.has(source.rule)) {
      ctx.addIssue({
        code: 'custom',
        path: ['sources', i, 'rule'],
        message: `Rule "${source.rule}" is listed twice`,
      });
    }
    listed.add(source.rule);
  });
  for (const rule of RuleIdSchema.options) {
    if (!listed.has(rule)) {
      ctx.addIssue({ code: 'custom', path: ['sources'], message: `Rule "${rule}" has no source` });
    }
  }
  if (pack.speed.legalMinKmh > pack.speed.legalMaxKmh) {
    ctx.addIssue({
      code: 'custom',
      path: ['speed', 'legalMinKmh'],
      message: 'The legal minimum is above the maximum',
    });
  }
  const { legalMinKmh, legalMaxKmh, stepKmh } = pack.speed;
  const checkLimit = (kmh: number, path: (string | number)[]): void => {
    if (kmh < legalMinKmh || kmh > legalMaxKmh || kmh % stepKmh !== 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['speed', ...path],
        message: `${kmh} km/h is outside ${legalMinKmh}–${legalMaxKmh} or off the ${stepKmh} km/h step`,
      });
    }
  };
  for (const [roadClass, kmh] of Object.entries(pack.speed.defaultByClassKmh)) {
    checkLimit(kmh, ['defaultByClassKmh', roadClass]);
  }
  pack.speed.schoolZoneKmh.forEach((kmh, i) => checkLimit(kmh, ['schoolZoneKmh', i]));
});

export type RuleId = z.infer<typeof RuleIdSchema>;
export type RulesPack = z.infer<typeof RulesPackSchema>;
