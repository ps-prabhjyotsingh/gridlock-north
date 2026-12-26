import { z } from 'zod';
import { IdSchema, PointSchema } from './common';
import { HintsEventSchema, JunctionCauseSchema, JunctionDelaysEventSchema } from './diagnostics';
import { EditBatchSchema, EditRejectReasonSchema } from './edits';
import { IncidentEventSchema } from './incidents';
import { IntersectionControlSchema, LaneGraphSchema } from './lane-graph';
import { RoadNetworkSchema } from './network';
import { RequestIdSchema } from './protocol';
import { PROTOCOL_VERSION, SIM_TICK_HZ } from './protocol-constants';
import { ChaosTypeNameSchema, TripModeSchema, TripPurposeSchema } from './scenario';

// Messages from the simulation worker to the app. They live apart from the
// app → worker commands in protocol.ts: the worker parses commands at run time
// but only builds these, so keeping them in their own module keeps their
// schemas out of the worker bundle.

/**
 * How far a `load` or `rewind` has got, for the loading veil (C14): `roads`
 * while the worker builds the lanes, then `traffic` while it runs the
 * warm-up. The UI shows the translation `loading.<step>`. Optional: a worker
 * may send none, and `ready` always ends the load.
 */
export const LoadProgressEventSchema = z.object({
  type: z.literal('loadProgress'),
  step: z.enum(['roads', 'traffic']),
});

/** Sent after every load or rewind; the app redraws the map from `laneGraph`. */
export const ReadyEventSchema = z.object({
  type: z.literal('ready'),
  protocol: z.literal(PROTOCOL_VERSION),
  scenarioId: IdSchema,
  laneGraph: LaneGraphSchema,
  /** Present when the map is an editable road network; the editor works on it. */
  network: RoadNetworkSchema.optional(),
  tickHz: z.literal(SIM_TICK_HZ),
  agentCount: z.number().int().nonnegative(),
});

/** Sent whenever ticks ran. Its buffers are transferred, not copied. */
const FrameEventShape = z.object({
  type: z.literal('frame'),
  tick: z.number().int().nonnegative(),
  /** Sim seconds since the run started: real time at 1×, the time cars drive in. */
  simTimeS: z.number().nonnegative(),
  /**
   * The game clock (C3): seconds since Monday 00:00 of the run's first week,
   * `scenario.startTimeS + simTimeS × clockScale`. It keeps counting past
   * Sunday; the time of day is `clockS % DAY_S` and the weekday
   * `floor(clockS / DAY_S) % 7` (0 = Monday). It places the run in the day;
   * trip and wait times are never measured on it. Absent until the worker
   * fills it (A12).
   */
  clockS: z.number().nonnegative().optional(),
  agentCount: z.number().int().nonnegative(),
  /** Float32Array, AGENT_FRAME_STRIDE values per agent. */
  agents: z.instanceof(ArrayBuffer),
  /** Uint8Array of LaneSignal values, one per lane. */
  laneSignals: z.instanceof(ArrayBuffer),
  /**
   * Uint8Array of LaneCongestion values, one per lane (C4): average speed as
   * a share of the limit, for congestion colours. Absent until the worker
   * fills it (A12); then it comes with every frame.
   */
  laneCongestion: z.instanceof(ArrayBuffer).optional(),
  /**
   * Incident events since the previous frame (C8), oldest first: ids rise,
   * ticks never fall, and none is later than the frame. Absent when there
   * were none.
   */
  incidents: z.array(IncidentEventSchema).min(1).optional(),
});

export const FrameEventSchema = FrameEventShape.superRefine(
  (frame: z.infer<typeof FrameEventShape>, ctx) => {
    frame.incidents?.forEach((event, i) => {
      const before = i > 0 ? frame.incidents![i - 1] : undefined;
      if (before && (event.id <= before.id || event.tick < before.tick)) {
        ctx.addIssue({
          code: 'custom',
          path: ['incidents', i],
          message: 'Incident events come oldest first',
        });
      }
      if (event.tick > frame.tick) {
        ctx.addIssue({
          code: 'custom',
          path: ['incidents', i, 'tick'],
          message: 'An incident event is no later than its frame',
        });
      }
    });
  },
);

/** Sent about once a second while running. */
export const StatsEventSchema = z.object({
  type: z.literal('stats'),
  tick: z.number().int().nonnegative(),
  agentCount: z.number().int().nonnegative(),
  stepMsAvg: z.number().nonnegative(),
  stepMsMax: z.number().nonnegative(),
  ticksPerSecond: z.number().nonnegative(),
});

/** How one of the scenario's goals stands (C15). */
export const GoalProgressSchema = z.object({
  /** The goal's `id` in the scenario. */
  id: IdSchema,
  /**
   * The figure the goal judges, in its target's unit, by the goal's kind:
   * - `max_average_trip_time_s`: the average driving time, in sim seconds to
   *   one decimal. Absent until a trip counts.
   * - `max_trip_delay_share`: the share traffic adds, to three decimals.
   *   Absent until a trip counts.
   * - `no_crashes`: crashes since the run's start time. Always present.
   * - `max_emergency_response_s`: the slowest response so far, in sim
   *   seconds to one decimal. Absent until a call has been answered.
   * - `max_gridlock`: the highest the meter has been since the run's start
   *   time, to three decimals. Always present.
   * - `max_spend`: dollars spent, the status's `spent`. Always present.
   */
  value: z.number().optional(),
  /**
   * Whether the goal would earn its star if the run ended now: `value` is at
   * most the target (`no_crashes`: zero), judged on `value` as sent, after
   * rounding. While `value` is absent, the trip goals are not met (nothing
   * has arrived) and the emergency goal is met (nothing was answered late).
   */
  met: z.boolean(),
});

/** How a run ended (C15). */
export const RunEndSchema = z.object({
  /**
   * - `finished`: the clock reached the end of the run (`scenario.durationS`).
   * - `gridlock`: the gridlock meter filled; the status's `gridlock` is 1.
   *
   * A Casual run never ends either way: its meter and goals only show.
   */
  reason: z.enum(['finished', 'gridlock']),
  /** Goals met at the end, one star each. A run lost to gridlock earns none. */
  stars: z.number().int().min(0).max(3),
});

/**
 * Where the run stands, for the HUD's stars, gridlock meter and money, and
 * for the result and run-over screens (C15). Sent right after every `ready`
 * (and its first frame), at least once every 10 ticks while ticks run, right
 * after every `mapChanged`, and at the tick the run ends, with `ended`.
 *
 * A run that has ended is over: its last status stands, and nothing changes
 * it until a `rewind` or a `load`. Until then `step` and `setSpeed` do
 * nothing, an `edit` is refused as `run_ended` (so spending after the result
 * can't change the stars), and `quote` and `inspect` answer as usual. A
 * `rewind` starts the run again on the map as edited, with `spent` kept.
 */
export const RunStatusEventSchema = z
  .object({
    type: z.literal('runStatus'),
    tick: z.number().int().nonnegative(),
    /**
     * The gridlock meter: 0 while traffic flows, rising while a large share
     * of it is stuck and draining as it moves again; 1 is full. The app warns
     * at half and near full.
     */
    gridlock: z.number().min(0).max(1),
    /**
     * Money left, in dollars: the scenario's `budget` less `spent`. Absent
     * when the scenario has no budget (Casual). Never below zero: an `edit`
     * the player can't afford is refused as `over_budget`.
     */
    money: z.number().nonnegative().optional(),
    /**
     * Dollars spent on edits since the level was loaded, refunds taken off;
     * a rewind keeps it, as it keeps the edits. Below zero when removals
     * refunded more than was built.
     */
    spent: z.number(),
    /** One entry per goal of the scenario, in its order. */
    goals: z.array(GoalProgressSchema).max(3),
    /** Present from the status that ends the run on. */
    ended: RunEndSchema.optional(),
  })
  .superRefine((status, ctx) => {
    const ids = new Set<string>();
    status.goals.forEach((goal, i) => {
      if (ids.has(goal.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['goals', i, 'id'],
          message: 'A goal is listed once',
        });
      }
      ids.add(goal.id);
    });
    if (status.ended?.reason === 'gridlock' && status.gridlock < 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['ended', 'reason'],
        message: 'A run is lost to gridlock only when the meter is full',
      });
    }
    if (status.ended) {
      const met = status.goals.filter((goal) => goal.met).length;
      const stars = status.ended.reason === 'gridlock' ? 0 : met;
      if (status.ended.stars !== stars) {
        ctx.addIssue({
          code: 'custom',
          path: ['ended', 'stars'],
          message:
            status.ended.reason === 'gridlock'
              ? 'A run lost to gridlock earns no stars'
              : 'A finished run earns one star for each goal met',
        });
      }
    }
  });

export const ErrorEventSchema = z.object({
  type: z.literal('error'),
  message: z.string(),
  /** True when the worker can't continue until the next `load`. */
  fatal: z.boolean(),
});

/** An `edit` command applied. The app redraws the map and keeps `inverse` for undo. */
export const MapChangedEventSchema = z.object({
  type: z.literal('mapChanged'),
  requestId: RequestIdSchema,
  /** The tick boundary the edits applied at. */
  tick: z.number().int().nonnegative(),
  network: RoadNetworkSchema,
  laneGraph: LaneGraphSchema,
  /** Edits that undo this change, in the order to send them. */
  inverse: EditBatchSchema,
  /** In dollars, from the price table; negative for a refund. Shown, not charged, in M1. */
  cost: z.number(),
  /** Cars removed because their lanes were deleted; their trips count as cancelled. */
  removedAgents: z.number().int().nonnegative(),
});

/** What a `quote` command's edits would cost, in dollars; negative for a refund. */
export const QuotedEventSchema = z.object({
  type: z.literal('quoted'),
  requestId: RequestIdSchema,
  cost: z.number(),
});

/** An `edit` or `quote` command couldn't apply; nothing changed. */
export const EditRejectedEventSchema = z.object({
  type: z.literal('editRejected'),
  requestId: RequestIdSchema,
  reason: EditRejectReasonSchema,
  /**
   * Which edit in the batch failed. `over_budget` and `run_ended` refuse the
   * batch as a whole: for them it is the index of the batch's last edit.
   */
  editIndex: z.number().int().nonnegative(),
  /** English detail for logs and debugging; never shown to players. */
  detail: z.string().optional(),
  /**
   * Where on the map the edit fails, in world metres, when the refusal has a
   * place (C14): for example where two roads would cross, or the middle of a
   * road left too short. The app puts its refusal tag here. Absent when the
   * refusal has no place, such as an unknown id.
   */
  conflictPoint: PointSchema.optional(),
});

/**
 * What an agent is doing now. The UI shows the translation
 * `agent.activity.<code>`; `causeAgentId` names who it's waiting for.
 */
export const AgentActivitySchema = z.enum([
  'driving',
  /** At a red or amber light. */
  'waiting_at_signal',
  /** Stopped at a stop sign, waiting its turn. */
  'waiting_at_stop',
  /** Giving way to `causeAgentId` (oncoming traffic, a car on the right, a pedestrian). */
  'giving_way',
  /** In a queue behind `causeAgentId`. */
  'queued',
  'changing_lanes',
  /** Circling for a free spot near the destination. */
  'looking_for_parking',
  /** Pulling into or out of a spot. */
  'parking',
  'parked',
  'double_parked',
  'in_drive_thru',
  'crashed',
  'broken_down',
  /** Pulling over for `causeAgentId`, an emergency vehicle. */
  'pulling_over',
  /** An emergency vehicle, tow truck or road crew on its way to a call. */
  'responding',
  /** Arrived at a call, working there. */
  'on_scene',
  /** Driving back to its depot. */
  'returning',
  /** A tow truck taking `causeAgentId` away. */
  'towing',
  'walking',
  'waiting_to_cross',
  'crossing',
  'jaywalking',
]);

/**
 * Why an agent is doing what it does. The UI shows the translation
 * `agent.reason.<code>` beside the activity; `causeAgentId` says who, where
 * there is someone.
 */
export const AgentReasonSchema = z.enum([
  /** Waiting: the light is red or amber. */
  'red_light',
  /** Waiting: a stop sign, until its turn. */
  'stop_sign',
  /** Giving way: oncoming traffic, for a left turn. */
  'oncoming_traffic',
  /** Giving way: a car on the right at a junction with no signs. */
  'car_on_right',
  /** Giving way: traffic on the road that keeps going, at a two-way stop or a roundabout. */
  'cross_traffic',
  /** Giving way: a pedestrian in or entering the crossing. */
  'pedestrian',
  /** Pulling over or waiting: an emergency vehicle with lights and siren. */
  'emergency_vehicle',
  /** Queued or stopped: a crash, breakdown, double-parked van or work zone blocks the lane ahead. */
  'blocked_lane',
  /** Queued: slow traffic ahead. */
  'traffic_ahead',
  /** Waiting: no room past the junction yet. */
  'junction_full',
  /** Changing lanes or merging: waiting for a gap. */
  'no_gap',
  /** Looking for parking: every spot near the destination is taken. */
  'parking_full',
  /** Responding or on scene: a crash. */
  'crash',
  /** Responding or on scene: a breakdown. */
  'breakdown',
  /** Responding or on scene: a medical call from a building. */
  'medical_call',
  /** Responding or on scene: a fire call from a building. */
  'fire_call',
  /** A road crew clearing debris after a crash (decision 18). */
  'debris',
  /** Crashed or broken down: waiting for the tow truck. */
  'waiting_for_tow',
]);

/** A trip-making agent's trip (cars, vans, trucks and pedestrians). Times are sim seconds. */
export const InspectedTripSchema = z.object({
  purpose: TripPurposeSchema,
  mode: TripModeSchema,
  fromZoneId: IdSchema,
  toZoneId: IdSchema,
  /** Time on the road so far. */
  elapsedS: z.number().nonnegative(),
  /**
   * The empty-road time: what the worker estimates a car alone on the roads
   * would take along the route as planned when it set off, with its stops,
   * turns and an average wait at each signal (C15). Trip goals and the trip
   * bar compare against it, so it has to be fair: time at the speed limits
   * alone makes traffic look worse than it is.
   */
  emptyRoadS: z.number().nonnegative(),
});

/**
 * A spotted chaos driver's record so far in this run (C13). The UI shows the
 * character name `persona.<type>` and the counts.
 */
export const InspectedChaosSchema = z.object({
  type: ChaosTypeNameSchema,
  /** Red lights it ran. */
  redsRun: z.number().int().nonnegative(),
  /** Stop signs it rolled through without stopping. */
  stopSignsRolled: z.number().int().nonnegative(),
  /** Near-misses it caused. */
  nearMisses: z.number().int().nonnegative(),
});

export const InspectedAgentSchema = z.object({
  kind: z.literal('agent'),
  agentId: z.number().int().nonnegative(),
  activity: AgentActivitySchema,
  /** Absent when the activity explains itself (driving, walking, parked). */
  reason: AgentReasonSchema.optional(),
  /** The agent this one is giving way to, queued behind, pulling over for or towing. */
  causeAgentId: z.number().int().nonnegative().optional(),
  /** The incident it's part of, held up by or responding to (C8 `incidentId`). */
  incidentId: z.number().int().nonnegative().optional(),
  /** How long it has been stopped without a break, in sim seconds; 0 while moving. */
  stoppedS: z.number().nonnegative(),
  /** Absent for emergency vehicles, tow trucks and road crews. */
  trip: InspectedTripSchema.optional(),
  /**
   * Present exactly when the agent's frame flags carry `spotted`: until a
   * chaos driver is spotted it inspects like any other driver.
   */
  chaos: InspectedChaosSchema.optional(),
});

/** One road's traffic arriving at an inspected junction. */
export const InspectedApproachSchema = z.object({
  roadId: IdSchema,
  /** Vehicles stopped or crawling in the queue now. */
  queued: z.number().int().nonnegative(),
  /** Average wait at the line over about the last 30 sim seconds; absent when nobody passed. */
  averageWaitS: z.number().nonnegative().optional(),
  /** Pedestrians waiting to cross this road here. */
  pedestriansWaiting: z.number().int().nonnegative(),
});

export const InspectedNodeSchema = z.object({
  kind: z.literal('node'),
  nodeId: IdSchema,
  control: IntersectionControlSchema,
  approaches: z.array(InspectedApproachSchema),
  /**
   * Why traffic is stuck here, when the sim can name one cause for certain
   * (C12). Absent otherwise: a quiet junction, or a busy corner with no
   * single cause.
   */
  cause: JunctionCauseSchema.optional(),
});

/** How full a parking lot or garage is (decision 22). */
export const InspectedLotSchema = z
  .object({
    kind: z.literal('lot'),
    lotId: IdSchema,
    capacity: z.number().int().min(1),
    occupied: z.number().int().nonnegative(),
    /**
     * Drivers circling for a spot who are headed for this lot or its zone
     * (activity `looking_for_parking`), for "Looking for parking: n" (C14).
     * Absent until the worker fills it (A22).
     */
    lookingForParking: z.number().int().nonnegative().optional(),
  })
  .refine((lot) => lot.occupied <= lot.capacity, {
    message: 'A lot holds no more cars than its capacity',
    path: ['occupied'],
  });

/** The agent left the map, or the id, node or lot is unknown. */
export const InspectedGoneSchema = z.object({ kind: z.literal('gone') });

/** The answer to an `inspect` command. */
export const InspectedEventSchema = z.object({
  type: z.literal('inspected'),
  requestId: RequestIdSchema,
  tick: z.number().int().nonnegative(),
  result: z.discriminatedUnion('kind', [
    InspectedAgentSchema,
    InspectedNodeSchema,
    InspectedLotSchema,
    InspectedGoneSchema,
  ]),
});

export const FromWorkerMessageSchema = z.discriminatedUnion('type', [
  LoadProgressEventSchema,
  ReadyEventSchema,
  FrameEventSchema,
  StatsEventSchema,
  ErrorEventSchema,
  MapChangedEventSchema,
  QuotedEventSchema,
  EditRejectedEventSchema,
  InspectedEventSchema,
  HintsEventSchema,
  JunctionDelaysEventSchema,
  RunStatusEventSchema,
]);

export type AgentActivity = z.infer<typeof AgentActivitySchema>;
export type AgentReason = z.infer<typeof AgentReasonSchema>;
export type InspectedTrip = z.infer<typeof InspectedTripSchema>;
export type InspectedChaos = z.infer<typeof InspectedChaosSchema>;
export type InspectedAgent = z.infer<typeof InspectedAgentSchema>;
export type InspectedApproach = z.infer<typeof InspectedApproachSchema>;
export type InspectedNode = z.infer<typeof InspectedNodeSchema>;
export type InspectedLot = z.infer<typeof InspectedLotSchema>;
export type InspectedEvent = z.infer<typeof InspectedEventSchema>;
export type LoadProgressEvent = z.infer<typeof LoadProgressEventSchema>;
export type ReadyEvent = z.infer<typeof ReadyEventSchema>;
export type FrameEvent = z.infer<typeof FrameEventSchema>;
export type StatsEvent = z.infer<typeof StatsEventSchema>;
export type GoalProgress = z.infer<typeof GoalProgressSchema>;
export type RunEnd = z.infer<typeof RunEndSchema>;
export type RunStatusEvent = z.infer<typeof RunStatusEventSchema>;
export type ErrorEvent = z.infer<typeof ErrorEventSchema>;
export type MapChangedEvent = z.infer<typeof MapChangedEventSchema>;
export type QuotedEvent = z.infer<typeof QuotedEventSchema>;
export type EditRejectedEvent = z.infer<typeof EditRejectedEventSchema>;
export type FromWorkerMessage = z.infer<typeof FromWorkerMessageSchema>;
