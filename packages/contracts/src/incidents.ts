import { z } from 'zod';
import { IdSchema } from './common';
import { ChaosTypeNameSchema, type ChaosTypeName } from './scenario';

// Incident events (C8, M2): what frames report when something happens, for the
// incident feed, the explainer and the report's safety numbers. Each event is
// sent once, in the first frame after it happens; the app keeps the feed.
//
// An incident is a chain of events that share an `incidentId`: for example a
// crash, then a call for a tow truck (and maybe one for an ambulance), each
// responder arriving on scene, and finally the lanes clearing. A near-miss is
// an incident of one event.

/** What happened. The feed shows the translation `incident.kind.<kind>`. */
export const IncidentKindSchema = z.enum([
  /** A risky move the other road user stopped for with less than about 1.5 s to spare (decision 2). */
  'near_miss',
  /** A risky move the other road user couldn't stop for. The wrecks block their lanes (decision 8). */
  'crash',
  /** A breakdown driver stopped in its lane. */
  'breakdown',
  /** Help was called: one event per responder sent (tow truck, ambulance, fire truck, road crew). */
  'call',
  /** A responder arrived. */
  'on_scene',
  /** The incident is over and its lanes are open again. */
  'cleared',
]);

/**
 * Why it happened, for the explainer: the translation `incident.cause.<cause>`
 * with the event's fields as parameters. Normal drivers never cause crashes
 * (decision 2), so every crash and near-miss names a chaos driver's move or a
 * jaywalker.
 */
export const IncidentCauseSchema = z.enum([
  /** A red-light runner went on red (`speedKmh`). */
  'ran_red_light',
  /** A red-light runner rolled through a stop sign without stopping or looking (`speedKmh`). */
  'ran_stop_sign',
  /** A lane weaver cut into too small a gap. */
  'unsafe_lane_change',
  /** A speeder was going too fast to stop (`speedKmh`, `limitKmh`). */
  'speeding',
  /** A distracted driver braked late. */
  'late_braking',
  /** A blocker entered the junction with no room past it. */
  'blocked_junction',
  /** A pedestrian crossed away from a crossing. */
  'jaywalking',
  /** A breakdown driver's car failed. */
  'mechanical_failure',
  /** A building's random medical call (decision 7). */
  'medical_emergency',
  /** A building's random fire call (decision 7). */
  'building_fire',
]);

/** Who was called or arrived, for `call`, `on_scene` and `cleared` events. */
export const ResponderSchema = z.enum(['tow_truck', 'ambulance', 'fire_truck', 'road_crew']);

const IncidentEventShape = z.object({
  /** Unique within the run, increasing in the order the events happened. */
  id: z.number().int().nonnegative(),
  /** The `id` of the incident's first event; a first event carries its own id. */
  incidentId: z.number().int().nonnegative(),
  kind: IncidentKindSchema,
  /** The cause of the whole incident, repeated on each of its events. */
  cause: IncidentCauseSchema,
  tick: z.number().int().nonnegative(),
  /** Where it happened, in world metres; the feed moves the map here. */
  x: z.number(),
  y: z.number(),
  /** The road it happened on, when on a road; its name (if any) goes in the explainer. */
  roadId: IdSchema.optional(),
  /** The junction it happened in, when in one. */
  nodeId: IdSchema.optional(),
  /** The building (zone) that called, for medical and fire calls. */
  zoneId: IdSchema.optional(),
  /**
   * Agents involved, by frame `id`: for a near-miss or crash the one who
   * took the risk first, then the other; for a breakdown the car; for
   * `call`, `on_scene` and `cleared` the responder.
   */
  agentIds: z.array(z.number().int().nonnegative()).max(4),
  /** For `call`, `on_scene` and `cleared`. */
  responder: ResponderSchema.optional(),
  /** Lanes the incident blocks from this event on; `cleared` reopens them. */
  laneIds: z.array(IdSchema).max(8).optional(),
  /** Crashes: someone was hurt, so an ambulance is called too (decision 7). */
  injury: z.boolean().optional(),
  /** Near-misses: how much time the other road user had to spare, in sim seconds. */
  spareS: z.number().nonnegative().optional(),
  /** `on_scene`: sim seconds from the call to arrival, for response-time goals and the report. */
  responseS: z.number().nonnegative().optional(),
  /** The risk-taker's speed at the moment, in km/h. */
  speedKmh: z.number().nonnegative().optional(),
  /** The speed limit where it happened, in km/h. */
  limitKmh: z.number().positive().optional(),
  /**
   * Near-misses and crashes: the chaos type of the driver who took the risk
   * (`agentIds[0]`), for the character name `persona.<chaosType>` (C13). It
   * rides on the event because that driver may have left the map by the time
   * the app asks. It is always the type the cause names (a `speeding`
   * incident is a `speeder`'s). Absent when a jaywalker caused it, and until
   * the worker fills it (A27).
   */
  chaosType: ChaosTypeNameSchema.optional(),
});

type IncidentEventShape = z.infer<typeof IncidentEventShape>;
type KindField =
  | 'responder'
  | 'laneIds'
  | 'injury'
  | 'spareS'
  | 'responseS'
  | 'speedKmh'
  | 'limitKmh'
  | 'zoneId'
  | 'chaosType';

const KIND_FIELDS: readonly KindField[] = [
  'responder',
  'laneIds',
  'injury',
  'spareS',
  'responseS',
  'speedKmh',
  'limitKmh',
  'zoneId',
  'chaosType',
];

/**
 * Whose move each risky cause is: an event's `chaosType` must be the type
 * its cause names, so the UI never shows the wrong character.
 */
const CHAOS_TYPE_OF_CAUSE: Partial<Record<IncidentCause, ChaosTypeName>> = {
  ran_red_light: 'red_light_runner',
  ran_stop_sign: 'red_light_runner',
  unsafe_lane_change: 'lane_weaver',
  speeding: 'speeder',
  late_braking: 'distracted',
  blocked_junction: 'blocker',
};

/** Risky moves and jaywalking: the only causes of near-misses and crashes (decision 2). */
const DRIVING_CAUSES: ReadonlySet<IncidentCause> = new Set([
  'ran_red_light',
  'ran_stop_sign',
  'unsafe_lane_change',
  'speeding',
  'late_braking',
  'blocked_junction',
  'jaywalking',
]);
/** Random calls from buildings (decision 7); their incidents start with the call. */
const BUILDING_CAUSES: ReadonlySet<IncidentCause> = new Set(['medical_emergency', 'building_fire']);

interface KindRule {
  /** Causes the kind may carry; omitted: any. */
  causes?: ReadonlySet<IncidentCause>;
  agents: [min: number, max: number];
  required: readonly KindField[];
  allowed: readonly KindField[];
}

const KIND_RULES: Record<IncidentKind, KindRule> = {
  near_miss: {
    causes: DRIVING_CAUSES,
    agents: [2, 4],
    required: ['spareS'],
    allowed: ['spareS', 'speedKmh', 'limitKmh', 'chaosType'],
  },
  crash: {
    causes: DRIVING_CAUSES,
    agents: [2, 4],
    required: ['laneIds', 'injury'],
    allowed: ['laneIds', 'injury', 'speedKmh', 'limitKmh', 'chaosType'],
  },
  breakdown: {
    causes: new Set(['mechanical_failure']),
    agents: [1, 1],
    required: ['laneIds'],
    allowed: ['laneIds'],
  },
  call: { agents: [1, 1], required: ['responder'], allowed: ['responder', 'zoneId'] },
  on_scene: {
    agents: [1, 1],
    required: ['responder', 'responseS'],
    allowed: ['responder', 'responseS', 'laneIds', 'zoneId'],
  },
  cleared: { agents: [1, 1], required: ['responder'], allowed: ['responder', 'laneIds', 'zoneId'] },
};

/**
 * What each kind of event must and may carry, and how events chain: a
 * near-miss, crash or breakdown starts its own incident; arrivals and
 * clearances follow an earlier event; a call follows the crash or breakdown
 * it is for, or starts a building's incident.
 */
export const IncidentEventSchema = IncidentEventShape.superRefine(
  (event: IncidentEventShape, ctx) => {
    const issue = (path: string, message: string): void => {
      ctx.addIssue({ code: 'custom', path: [path], message });
    };
    const a = `${/^[aeiou]/.test(event.kind) ? 'An' : 'A'} ${event.kind}`;
    const rule = KIND_RULES[event.kind];
    if (rule.causes && !rule.causes.has(event.cause)) {
      issue('cause', `${a} can't be caused by ${event.cause}`);
    }
    const [min, max] = rule.agents;
    if (event.agentIds.length < min || event.agentIds.length > max) {
      const count = min === max ? `${min}` : `${min} to ${max}`;
      issue('agentIds', `${a} involves ${count} agent${max === 1 ? '' : 's'}`);
    }
    for (const field of KIND_FIELDS) {
      const present = event[field] !== undefined;
      if (!present && rule.required.includes(field)) {
        issue(field, `${a} needs ${field}`);
      } else if (present && !rule.allowed.includes(field)) {
        issue(field, `${a} doesn't carry ${field}`);
      }
    }
    const building = BUILDING_CAUSES.has(event.cause);
    if (event.zoneId !== undefined && !building) {
      issue('zoneId', 'Only calls from buildings name a zone');
    }
    if (event.kind === 'call' && building && event.zoneId === undefined) {
      issue('zoneId', 'A call from a building names its zone');
    }
    if (event.chaosType !== undefined && event.cause === 'jaywalking') {
      issue('chaosType', 'A jaywalker is not a chaos driver');
    } else if (event.chaosType !== undefined) {
      const expected = CHAOS_TYPE_OF_CAUSE[event.cause];
      if (expected !== undefined && expected !== event.chaosType) {
        issue('chaosType', `${event.cause} is a ${expected}'s move, not a ${event.chaosType}'s`);
      }
    }
    const starts =
      event.kind === 'near_miss' || event.kind === 'crash' || event.kind === 'breakdown';
    const mayStart = starts || (event.kind === 'call' && building);
    if (event.incidentId > event.id) {
      issue('incidentId', 'An incident starts at or before its events');
    } else if (starts && event.incidentId !== event.id) {
      issue('incidentId', `${a} starts its own incident`);
    } else if (!mayStart && event.incidentId === event.id) {
      issue('incidentId', `${a} follows an earlier event of its incident`);
    }
  },
);

export type IncidentKind = z.infer<typeof IncidentKindSchema>;
export type IncidentCause = z.infer<typeof IncidentCauseSchema>;
export type Responder = z.infer<typeof ResponderSchema>;
export type IncidentEvent = z.infer<typeof IncidentEventSchema>;
