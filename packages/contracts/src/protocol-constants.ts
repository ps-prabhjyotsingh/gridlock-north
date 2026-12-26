/**
 * Plain protocol constants. They live apart from the zod schemas so that code
 * importing only these (the app's main thread) doesn't bundle zod.
 */

/** Version of the app ↔ worker message protocol. */
export const PROTOCOL_VERSION = 1;

/** The simulation advances in fixed 0.1 s ticks; speed changes how many run per second. */
export const SIM_TICK_HZ = 10;
export const SIM_DT_S = 0.1;

/** Seconds in a day on the game clock (frames' `clockS`, scenarios' `startTimeS`). */
export const DAY_S = 24 * 3600;

/** Agent kinds as stored in the `kind` field of a frame. */
export const AgentKind = {
  car: 0,
  van: 1,
  truck: 2,
  pedestrian: 3,
  ambulance: 4,
  fireTruck: 5,
  towTruck: 6,
  roadCrew: 7,
} as const;

/**
 * Bits in the `flags` field of a frame. Bits 14–16 hold the chaos type (see
 * `agentChaosType`), bit 17 is `spotted`, and bits 18–23 are free. A Float32
 * holds every bit up to 23 exactly.
 */
export const AgentFlag = {
  braking: 1,
  stopped: 2,
  /**
   * A chaos driver (A16). Set exactly when the chaos bits hold a type other
   * than `ChaosType.none`.
   */
  chaos: 4,
  /**
   * Responding to a call with lights and siren (ambulance, fire truck):
   * traffic pulls to the right and stops. `lights` is set too.
   */
  siren: 8,
  /**
   * Indicating left: before and during a lane change to the left, and when
   * about to turn left or U-turn at a junction (A9). At most one of the two
   * indicator bits is set.
   */
  indicatingLeft: 16,
  /** Indicating right: as `indicatingLeft`, for lane changes and turns to the right. */
  indicatingRight: 32,
  /** Crashed: stopped where it happened, blocking its lane until a tow truck clears it. */
  crashed: 64,
  /** Broken down in its lane, waiting for a tow truck. */
  brokenDown: 128,
  /**
   * Parked in a curb spot: drawn where it sits, but not simulated and not
   * counted towards the agent budget. Cars in lots and garages are not sent.
   */
  parked: 256,
  /** Pulling into or out of a curb spot or a lot entrance; it blocks its lane meanwhile. */
  parking: 512,
  /** A van stopped in its lane at a delivery stop, blocking it. */
  doubleParked: 1024,
  /**
   * Flashing lights: on every emergency vehicle with `siren`, on emergency
   * vehicles at a scene, and on tow trucks and road crews at work. The
   * renderer picks the colours by kind.
   */
  lights: 2048,
  /** A tow truck carrying a wreck or a broken-down car away. */
  towing: 4096,
  /** A pedestrian crossing away from any crossing (A20). */
  jaywalking: 8192,
  /**
   * A chaos driver the player has seen misbehave (C13): set at its first
   * notable act (running a red, rolling a stop sign, speeding, weaving,
   * looking away, blocking a junction, breaking down, or a near-miss or crash
   * it caused) and kept until it leaves. The app tints the car from then on
   * and may show its character name. Only ever set together with `chaos`.
   */
  spotted: 131072,
} as const;

/**
 * Chaos driver types (A16), stored in bits 14–16 of a frame's `flags`. The
 * order matches `ChaosTypeNameSchema` in the scenario contract.
 */
export const ChaosType = {
  none: 0,
  speeder: 1,
  laneWeaver: 2,
  redLightRunner: 3,
  distracted: 4,
  blocker: 5,
  breakdown: 6,
} as const;

export const AGENT_CHAOS_SHIFT = 14;
export const AGENT_CHAOS_MASK = 0b111 << AGENT_CHAOS_SHIFT;

/** A frame agent's chaos type (a `ChaosType` value) from its `flags` field. */
export function agentChaosType(flags: number): number {
  return (flags & AGENT_CHAOS_MASK) >>> AGENT_CHAOS_SHIFT;
}

/**
 * Emote ids in the `emote` field of a frame. The sim picks at most one per
 * agent from its state, and only for notable states; the app shows a few at
 * once, in `EMOTE_PRIORITY` order. Names say the situation, not the picture.
 */
export const Emote = {
  none: 0,
  /** Stuck in a queue for a long time. */
  longQueue: 1,
  /** Waiting at a long red light. */
  longRed: 2,
  /** A speeder going well over the limit. */
  speeding: 3,
  /** A red-light runner that just went through on red. */
  ranRed: 4,
  /** A distracted driver. */
  distracted: 5,
  /** A lane weaver cutting between lanes. */
  weaving: 6,
  /** Just had a near-miss. */
  nearMiss: 7,
  /** Crashed, before help is on the way. */
  crashed: 8,
  /** Crashed or broken down, with a tow truck on the way. */
  helpComing: 9,
  /** Broken down. */
  brokenDown: 10,
  /** Circling for parking. */
  seekingParking: 11,
  /** Waiting in a drive-thru line. */
  driveThru: 12,
  /** Pulling over for an emergency vehicle. */
  pullingOver: 13,
  /** A pedestrian waiting a long time to cross. */
  waitingToCross: 14,
  /** Arrived on time (shown sparingly). */
  arrivedOnTime: 15,
} as const;

/** Every emote but `none`, most severe first: when the app caps how many show, earlier ones win. */
export const EMOTE_PRIORITY: readonly number[] = [
  Emote.crashed,
  Emote.nearMiss,
  Emote.brokenDown,
  Emote.helpComing,
  Emote.ranRed,
  Emote.pullingOver,
  Emote.longQueue,
  Emote.weaving,
  Emote.speeding,
  Emote.distracted,
  Emote.waitingToCross,
  Emote.longRed,
  Emote.seekingParking,
  Emote.driveThru,
  Emote.arrivedOnTime,
];

/**
 * Float32 values per agent in a frame's `agents` buffer, in this order.
 * x and y are the vehicle's centre in world metres; heading is in radians
 * (0 = east, positive turns towards +y/south); speed is in m/s.
 */
export const AGENT_FRAME_FIELDS = [
  'id',
  'x',
  'y',
  'heading',
  'speed',
  'kind',
  'flags',
  'emote',
] as const;
export const AGENT_FRAME_STRIDE = AGENT_FRAME_FIELDS.length;

/** One byte per lane in `laneSignals`, indexed like `laneGraph.lanes`. */
export const LaneSignal = {
  none: 0,
  green: 1,
  amber: 2,
  red: 3,
} as const;

/**
 * One byte per lane in `laneCongestion`, indexed like `laneGraph.lanes`: the
 * average speed of the lane's cars over about the last 30 sim seconds, as a
 * whole percentage of its speed limit from `stopped` (0) to `freeFlow` (100;
 * faster counts as 100). `noTraffic` means no car used the lane in that time;
 * the app leaves such lanes uncoloured. Values 101–254 are unused.
 */
export const LaneCongestion = {
  stopped: 0,
  freeFlow: 100,
  noTraffic: 255,
} as const;
