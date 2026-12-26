import {
  AGENT_CHAOS_SHIFT,
  AGENT_FRAME_STRIDE,
  AgentFlag,
  AgentKind,
  ChaosType,
  Emote,
  LaneCongestion,
  LaneSignal,
  SIM_DT_S,
  SIM_TICK_HZ,
  type AgentActivity,
  type AgentReason,
  type ChaosTypeName,
  type HintPin,
  type IncidentCause,
  type IncidentEvent,
  type InspectedApproach,
  type IntersectionControl,
  type JunctionCause,
  type JunctionDelay,
  type LaneGraph,
  type Zone,
} from '@gridlock/contracts';
import { ON_V1, type RuleParams } from '@gridlock/rules';
import {
  BREAKDOWN_AFTER_MAX,
  BREAKDOWN_AFTER_MIN,
  BREAKDOWN_CLEAR_GAME_S,
  BREAKDOWN_DECEL,
  CHAOS_EMOTE_TICKS,
  CHAOS_SEED_SALT,
  ChaosDice,
  LAST_MOMENT_S,
  LOOK_AWAY_EVERY_MAX,
  LOOK_AWAY_EVERY_MIN,
  LOOK_AWAY_FOR_MAX,
  LOOK_AWAY_FOR_MIN,
  NO_CHAOS,
  RUN_RED_TICKS,
  RUN_SHARE,
  SPEEDER_DESIRED_MAX,
  SPEEDER_DESIRED_MIN,
  SPEEDING_EMOTE_SHARE,
  WEAVER_BEHIND_BRAKE,
  WEAVER_DESIRED_MAX,
  WEAVER_DESIRED_MIN,
  WEAVER_EAGERNESS,
  speederIdm,
  type ChaosSettings,
} from './chaos';
import {
  HELD_ACTIVITY,
  Held,
  MAX_PINS,
  QUEUE_GAP_M,
  QUEUE_LOOK_CARS,
  LONG_RED_MIN_CARS,
  OVERFLOW_CARS,
  QUEUE_SPEED,
  SPILL_QUEUE_HEAD_M,
  isBusy,
  junctionCause,
  junctionScore,
  type ApproachStats,
} from './diagnostics';
import { PACE_GAIN, PACE_START, STUCK_PACE, redCost } from './run-status';
import { DEFAULT_IDM, idmAcceleration, type IdmParams } from './idm';
import {
  CONTACT_M,
  CRASH_CLEAR_GAME_S,
  CRASH_INJURY_SHARE,
  LATE_REACTION_TICKS,
  RISK_AFTER_RED_TICKS,
  RISK_AFTER_SPEEDING_TICKS,
  NEAR_MISS_BRAKE,
  NEAR_MISS_COOLDOWN_TICKS,
  NEAR_MISS_S,
  causeOf,
} from './safety';
import { Control, buildJunctionTables, type JunctionTables } from './junctions';
import { buildLaneGroups, project, type LaneGroups, type Path } from './lane-groups';
import { createPrng, keyedRandom, mix, type Prng } from './prng';
import {
  RouteFinder,
  buildRouteGraph,
  driverKey,
  freeTime,
  pathCost,
  pickByScore,
  refreshCosts,
  worthSwitching,
  type RouteGraph,
} from './routing';
import { zoneCentre } from './zones';
import {
  CREW_SEED_SALT,
  CREW_SHARE,
  CREW_WORK_GAME_S,
  EDGE_YARD,
  MAX_EVENT_LANES,
  ON_SCENE_RANGE_M,
  RESPONDER_KEY_BASE,
  ROAD_CREW_LENGTH_M,
  SCENE_GAP_M,
  SCENE_MIN_S_M,
  SCENE_PAST_SHARE,
  SCENE_QUEUE_CARS,
  SCENE_STOP_MIN_GAP_M,
  TOW_TRUCK_LENGTH_M,
  TOW_WORK_GAME_S,
  Work,
  fleetOf,
  type ResponderJob,
  type ResponderKind,
  type YardOut,
} from './responders';

const KMH_TO_MS = 1 / 3.6;
const DT = SIM_DT_S;
const CAR_LENGTH_M = 4.5;
const SPAWN_SPACING_M = 12;
const SPAWN_ATTEMPTS = 40;
/** Vehicles stop this far before the stop line. */
const STOP_LINE_BUFFER_M = 1;
/** Each driver wants a fixed share of the speed limit, drawn from this range. */
const DESIRED_SPEED_MIN = 0.85;
const DESIRED_SPEED_MAX = 1.1;
/**
 * Mixed into the run's seed for a trip driver's desired speed and for the
 * places drivers pick (a fixed-fleet car's next destination, a roaming car's
 * turn), to keep each kind of draw apart from the others.
 */
const DESIRED_SEED_SALT = 0x2545f491;
const PICK_SEED_SALT = 0x5bd1e995;
/** How many lanes beyond the current one a vehicle looks for a leader. */
const LOOKAHEAD_LANES = 2;
/**
 * How far back past a junction's approach lanes it looks for traffic that
 * could arrive within a gap: up to this many lanes and connectors, and no
 * further than a car could cover at LOOKBACK_SPEED (above any limit a driver
 * keeps to: 60 km/h × DESIRED_SPEED_MAX is 18.3 m/s).
 */
const LOOKBACK_LANES = 4;
const LOOKBACK_SPEED = 20;
const BRAKING_FLAG_ACCEL = -0.5;
const STOPPED_FLAG_SPEED = 0.1;
/** A connector's phases are bits of a 32-bit mask. */
export const MAX_SIGNAL_PHASES = 32;

// Give-way at junctions (A8).
/**
 * Approaching cars start deciding whether they may enter this far from the
 * stop line, or further when their comfortable stopping distance plus this
 * margin is longer, so a closed gate always leaves room to stop.
 */
const DECISION_RANGE_M = 60;
/** A car counts as having arrived at a junction this close to the stop line. */
const ARRIVAL_RANGE_M = 10;
/**
 * A car has made its full stop when this slow and within its stopping gap of
 * the line plus STOPPED_MARGIN_M: cars stop IDM's `minGap` short of a stop line,
 * as of any leader.
 */
const STOPPED_SPEED = 0.3;
const STOPPED_MARGIN_M = 1.5;
/** `agentCommitted` for a left turn finishing through its amber and all-red (1 = committed). */
const FINISHING_LEFT = 2;
/** `agentCommitted` for a car let in after a long wait (see `waitedLong`). */
const LET_IN = 3;
/**
 * A driver held this long at a two-way stop, or where nothing controls the
 * junction, is let in: the next car that would go first and can still stop
 * holds back for it (see `letsIn`). Without this, steady traffic with no gap
 * long enough keeps a side street, or a left turn off a main street with no
 * turn lane, waiting for good.
 */
const LET_IN_AFTER_TICKS = 30 * SIM_TICK_HZ;
/** `agentRunning`: a red-light runner chose to go through its amber or red, or to roll through its stop sign. */
const RUNS_LIGHT = 1;
const ROLLS_STOP = 2;
/**
 * Cars count as arriving together within this many ticks of the first of them
 * (when they will reach the line); at stops, as stopping together within
 * STOP_TOGETHER_TICKS, since the first to stop goes first.
 */
const TOGETHER_TICKS = 10;
const STOP_TOGETHER_TICKS = 5;
/**
 * A car gives way to one with right of way that would reach their conflict
 * point within this many seconds, or within the time it needs to get clear of
 * that point plus GAP_MARGIN_S, whichever is longer.
 */
const CRITICAL_GAP_S = 4;
const GAP_MARGIN_S = 1.0;
/** Cars start slowing for a lower limit ahead once that takes at least this much braking, m/s². */
const SLOW_FOR_LIMIT_DECEL = 1;
/** Speed floor for estimating when an approaching car will reach a conflict point. */
const GAP_SPEED_FLOOR = 2;
/** A car in the junction blocks a conflicting path until its rear is this far past the point. */
const CLEARANCE_M = 1;
/** A lone car's empty-road time counts this long stopped at a stop sign or a red light, s. */
const ALONE_STOP_S = 1;
/**
 * Diagnostics only: a path that starts out against a left turn's own
 * direction (the dot product of their unit directions is under this) is
 * oncoming traffic; anything else it gives way to is cross traffic.
 */
const ONCOMING_DOT = -0.5;
/** Room a car needs past the junction: its length plus this. */
const ROOM_MARGIN_M = 2;
/** One driver in this many enters a junction without room past it (decided 2026-10-29). */
const IMPATIENT_ONE_IN = 10;
/** Turns sharper than this (as a sine) put the other approach to one side. */
const SIDE_SINE = 0.5;

// Lane changes (A9), after MOBIL (Kesting, Treiber and Helbing, 2007).
/** Drivers count the gain or loss they cause the cars behind them at this share of their own. */
const POLITENESS = 0.3;
/** A change by choice must gain at least this much acceleration, m/s². */
const CHANGE_THRESHOLD = 0.1;
/**
 * Lean toward the right, m/s². Ontario lets drivers pass on either side, and
 * slower traffic keeps right (decided 2026-10-29): moving right needs a gain
 * above CHANGE_THRESHOLD − this, so drivers who aren't passing drift right,
 * and moving left needs CHANGE_THRESHOLD + this.
 */
const KEEP_RIGHT_BIAS = 0.15;
/** Each car weighs a change by choice every this many ticks, staggered by id. */
const CHANGE_EVERY_TICKS = 5;
/** Cars signal this long before moving over (decided 2026-10-29: about 1 s)... */
const SIGNAL_TICKS = 10;
/** ...then glide across over this long, in both lanes until it ends. */
const GLIDE_TICKS = 25;
/** A glide must end at least this far before the stop line. */
const GLIDE_CLEAR_M = 5;
/** After a change, a car waits this long before weighing another. */
const CALM_TICKS = 30;
/** Bumper gaps a change needs ahead and behind in the new lane. */
const CHANGE_GAP_M = 1;
/** No changes by choice this close to the stop line. */
const DISCRETIONARY_CLEAR_M = 30;
/** A car that needs another lane for its next turn moves toward it this close to the line. */
const MANDATORY_ZONE_M = 150;
/**
 * Closer than this it slows down to look for a gap, and accepts harder braking
 * from the car it cuts in front of, up to URGENT_BRAKE at GIVE_UP_M.
 */
const URGENT_M = 60;
const URGENT_BRAKE = 4;
/** Still without a gap this close, it stays in its lane and misses its turn (decided 2026-10-29). */
const GIVE_UP_M = 10;
/** The speed a car looking for a gap slows to, m/s. */
const SEARCH_SPEED = 3;
/** A lane is beside a car when its centreline passes within this many lane widths. */
const BESIDE_WIDTHS = 1.5;
/** Cars indicate a turn from this far before the stop line. */
const INDICATE_TURN_M = 30;

// Routing (A10).
/** Travel times refresh every this many ticks, 5 s (decided 2026-10-29). */
const REFRESH_TICKS = 50;
/**
 * Each refresh moves a lane's smoothed speed this share of the way to the
 * mean speed of the cars on it over the last 5 s, so it remembers about 30 s.
 */
const FLOW_SMOOTHING = 1 / 6;
/** Speed floor for travel times, m/s: a stopped lane costs a lot, but not forever. */
const FLOW_FLOOR = 0.5;
/** Between roads, a car re-plans its turn ahead only while at least this far from the line. */
const REPLAN_CLEAR_M = 100;
/** Random destinations a car tries before giving up on reaching one and roaming. */
const DESTINATION_TRIES = 4;
/** Congestion (A12, C4) averages the last this many refreshes: 6 × 5 s, about 30 sim seconds. */
const CONGESTION_SLOTS = 6;
const NO_ROUTE = new Int32Array(0);

// Trips (A11).
/** A zone's access point keeps this far from either end of its lane, m. */
const ACCESS_END_M = 10;
/** Junctions within this many metres of the outermost one count as the map edge (A19). */
const EDGE_NODE_SLACK_M = 1;

/**
 * Where a zone's cars join and leave the road (decided 2026-10-29): the point
 * nearest its centre on the nearest road, in each direction the road runs.
 * Per direction: its group, the lane cars pull out into (the rightmost), and
 * how far along it that is, as a share of the lane's length.
 */
export interface ZoneAccess {
  groups: number[];
  lanes: number[];
  shares: number[];
  /**
   * For a zone past the edge of a real map (C16), the only direction its cars
   * pull out in, as an index into the lists above: onto the map. The other way
   * they would turn round at the edge and block the cars leaving there.
   */
  inward?: number;
}

/** A tow yard (A19): its key, where responders set off, and the `access` entry they go back to. */
interface Yard {
  key: string;
  entry: ZoneAccess;
  home: number;
}

/** A trip car that left the road: it arrived, or its trip was cancelled. */
export interface TripOutcome {
  trip: number;
  tick: number;
  arrived: boolean;
  /** It left as a wreck or a broken-down car (never true of one that arrived). */
  towed: boolean;
}

/** The contract's name for each `ChaosType` value, for events and inspect. */
const CHAOS_NAMES: readonly (ChaosTypeName | undefined)[] = [
  undefined,
  'speeder',
  'lane_weaver',
  'red_light_runner',
  'distracted',
  'blocker',
  'breakdown',
];

/** What tap-for-details learns about a car from the sim; the session adds its trip. */
export interface AgentInsight {
  activity: AgentActivity;
  reason?: AgentReason;
  /** The id of the car it waits for or queues behind. */
  causeAgentId?: number;
  incidentId?: number;
  /** Sim seconds it has been stopped without a break; 0 while moving. */
  stoppedS: number;
  /** The caller's number for its trip, -1 when it has none. */
  trip: number;
  /** A spotted chaos driver's type and record. */
  chaos?: { type: ChaosTypeName; redsRun: number; stopSignsRolled: number; nearMisses: number };
}

/** What tap-for-details learns about a junction. */
export interface NodeInsight {
  control: IntersectionControl;
  approaches: InspectedApproach[];
  cause?: JunctionCause;
}

/** Outcome of `depart`: the car's id, or why it can't set off. */
export const DEPART_WAIT = -1;
export const DEPART_IMPOSSIBLE = -2;

/**
 * About one driver in ten enters a junction without room past it (decided
 * 2026-10-29); fixed per driver by its key, so it draws nothing from the PRNG.
 */
export function isImpatient(driver: number): boolean {
  return (Math.imul(driver, 2654435761) >>> 0) % IMPATIENT_ONE_IN === 0;
}

type Column = Int32Array | Float64Array | Uint8Array;

/** A copy of a typed array with one more value at the end. */
function append<T extends Column>(array: T, value: number): T {
  const out = new (array.constructor as new (length: number) => T)(array.length + 1);
  out.set(array);
  out[array.length] = value;
  return out;
}

/** Every per-agent column, with its type and the value a new car starts with. */
const AGENT_COLUMNS = [
  ['agentId', Int32Array, 0],
  ['agentKey', Int32Array, 0],
  ['agentChances', Int32Array, 0],
  ['agentPicks', Int32Array, 0],
  ['agentLane', Int32Array, 0],
  ['agentNext', Int32Array, -1],
  ['agentS', Float64Array, 0],
  ['agentV', Float64Array, 0],
  ['agentAcc', Float64Array, 0],
  ['agentDesired', Float64Array, 1],
  ['agentLength', Float64Array, CAR_LENGTH_M],
  ['agentArrivedAt', Int32Array, -1],
  ['agentStoppedAt', Int32Array, -1],
  ['agentCommitted', Uint8Array, 0],
  ['agentGate', Uint8Array, 1],
  ['agentTarget', Int32Array, -1],
  ['agentChangeTo', Int32Array, -1],
  ['agentChangeAge', Int32Array, 0],
  ['agentChangeS', Float64Array, 0],
  ['agentGlideFrom', Int32Array, -1],
  ['agentGlideLeft', Int32Array, 0],
  ['agentGlideDelta', Float64Array, 0],
  ['agentGlideX', Float64Array, 0],
  ['agentGlideY', Float64Array, 0],
  ['agentCalmUntil', Int32Array, 0],
  ['agentYieldTo', Int32Array, -1],
  ['agentDest', Int32Array, -1],
  ['agentStep', Int32Array, 0],
  ['agentLoops', Uint8Array, 0],
  ['agentTrip', Int32Array, -1],
  ['agentDestZone', Int32Array, -1],
  // Chaos drivers (A16).
  ['agentChaos', Uint8Array, ChaosType.none],
  ['agentRunFor', Int32Array, -1],
  ['agentRuns', Uint8Array, 0],
  ['agentLookAt', Int32Array, -1],
  ['agentLookUntil', Int32Array, -1],
  ['agentBreakAt', Int32Array, -1],
  ['agentBrokenAt', Int32Array, -1],
  ['agentRunning', Uint8Array, 0],
  ['agentRanRedAt', Int32Array, -1],
  ['agentRanStop', Uint8Array, 0],
  // Incidents (A17).
  ['agentCrashedAt', Int32Array, -1],
  ['agentNearMissAt', Int32Array, -1],
  ['agentSpeedingAt', Int32Array, -1],
  // Diagnostics (A27): read by inspect and the junction causes, never by the driving rules.
  ['agentHeld', Uint8Array, 0],
  ['agentHeldBy', Int32Array, -1],
  ['agentHeldMoving', Uint8Array, 0],
  ['agentSlowTicks', Int32Array, 0],
  ['agentRedTicks', Int32Array, 0],
  ['agentStillSince', Int32Array, -1],
  ['agentIncident', Int32Array, -1],
  ['agentSpotted', Uint8Array, 0],
  ['agentRedsRun', Int32Array, 0],
  ['agentStopsRolled', Int32Array, 0],
  ['agentNearMisses', Int32Array, 0],
  // The gridlock meter (A28): read by the meter alone, never by the driving rules.
  ['agentPace', Float64Array, PACE_START],
  // Junction delays (C12, the result chip): read by the per-minute figures alone.
  // The tick the car joined the road it is on (or set off), and what the
  // lanes since then take alone at their limits.
  ['agentJoinTick', Int32Array, 0],
  ['agentJoinFree', Float64Array, 0],
  // Tow trucks and road crews (A19): what kind of vehicle, its job (an index
  // into `jobs`) and what it is doing, and the tick its work at the scene ends.
  ['agentKind', Uint8Array, AgentKind.car],
  ['agentJob', Int32Array, -1],
  ['agentWork', Uint8Array, Work.none],
  ['agentWorkUntil', Int32Array, -1],
] as const;

type AgentColumn = (typeof AGENT_COLUMNS)[number][0];

interface SignalTiming {
  offsetDs: number;
  cycleDs: number;
  greenDs: number[];
  amberDs: number[];
  allRedDs: number[];
}

/** A vehicle crossing from one lane into the next (test and debugging hook). */
export interface LaneEnterEvent {
  tick: number;
  agent: number;
  fromLane: number;
  toLane: number;
  /** LaneSignal state of `toLane` at the moment of entry. */
  signal: number;
}

export interface SimulationOptions {
  idm?: IdmParams;
  onLaneEnter?: (event: LaneEnterEvent) => void;
  /** Chaos drivers (A16). Omitted: none. */
  chaos?: ChaosSettings;
  /** Game-clock seconds per sim second, for times set in game minutes. Omitted: 1. */
  clockScale?: number;
  /** The road rules (A15). Omitted: ON-v1. */
  rules?: RuleParams;
}

/** Refuse a pack whose rules the sim doesn't implement, rather than run it wrongly. */
function checkSupported(rules: RuleParams): void {
  const unsupported = (what: string) =>
    new Error(`Rules pack "${rules.id}": ${what} isn't supported`);
  if (rules.drivingSide !== 'right') throw unsupported(`driving on the ${rules.drivingSide}`);
  if (rules.speedUnit !== 'kmh') throw unsupported(`speeds in ${rules.speedUnit}`);
}

/** Read-only view of agent state, indexed by agent. */
export interface AgentState {
  /** Stable id, as written to frames; it stays with the car when others are removed. */
  readonly id: Int32Array;
  /** Who drives it: the same number is the same driver in a replay, whatever id the car gets. */
  readonly key: Int32Array;
  readonly lane: Int32Array;
  /** Front-bumper position along the lane, m. */
  readonly s: Float64Array;
  /** Speed, m/s. */
  readonly v: Float64Array;
  /** Vehicle length, m. */
  readonly length: Float64Array;
  /** The speed the driver wants, as a share of the limit. */
  readonly desired: Float64Array;
  /** The caller's number for a trip car's trip; -1 for other cars. */
  readonly trip: Int32Array;
}

/**
 * The headless simulation: deterministic, no timers, no browser APIs.
 * Vehicles follow lanes with IDM, give way at junctions (A8), change lanes
 * with MOBIL to pass or to reach the lane for their next turn (A9), and take
 * the fastest route to their destination by measured travel times (A10).
 * Trip cars (A11) pull out at a zone's access point and leave the road at
 * their destination's.
 */
export class Simulation {
  private tick = 0;
  private readonly idm: IdmParams;
  /** Chaos drivers (A16): who they are and the chances they take, on a stream of their own. */
  private readonly chaos: ChaosDice;
  private readonly speederIdm: IdmParams;
  /**
   * Ticks a broken-down car or a wreck stays when no tow truck can reach it
   * (no yard and no map edge has a way there) before it leaves the road on
   * its own, as before tow trucks came (decision 30, A17).
   */
  private readonly breakdownClearTicks: number;
  private readonly crashClearTicks: number;
  /** Ticks a tow truck and a road crew work at a scene (A19). */
  private readonly towWorkTicks: number;
  private readonly crewWorkTicks: number;
  /** Every tow truck's and road crew's call this run, in the order they came (A19). */
  private jobs: ResponderJob[] = [];
  /**
   * Tow yards (A19): where responders set off from, and the access point
   * (`access` index) they drive back to and leave the road at. The map edge
   * stands in for a yard on maps that have none.
   */
  private yards: Yard[] = [];
  /** Trucks and crews out from each yard, by key; kept through edits. */
  private readonly yardsOut = new Map<string, YardOut>();
  /** The yard each responder on the road came from, by frame id. */
  private readonly responderYard = new Map<number, string>();
  /** Incidents that have had their `cleared` event (exactly one each). */
  private readonly clearedIncidents = new Set<number>();
  /** Incident events since `takeIncidents` last ran, oldest first (C8). */
  private incidentsOut: IncidentEvent[] = [];
  private nextIncidentId = 0;
  /** Per lane: its road's id, or its junction's for a connector, for incident events. */
  private laneRoadId: (string | undefined)[] = [];
  private laneNodeId: (string | undefined)[] = [];
  /**
   * Trips that left each junction since `takeJunctionDelays` last ran, by node
   * id: how many, their ticks through and their seconds alone at the limits.
   */
  private delaysOut = new Map<string, { trips: number; ticks: number; freeS: number }>();
  /** The car behind the gap `consider` kept, or -1 for a stop line or the lane's end. */
  private gapAgent = -1;
  /** The road rules in force (A15). */
  readonly rules: RuleParams;
  /** Right on red after a full stop, where a lane turns right at a signal (HTA s. 144(19)). */
  private readonly rightOnRed: boolean;
  private readonly seed: number;
  private readonly rng: Prng;
  /** Routing totals since the start, for tests and probes: arrivals, and routes re-planned by need or switched by choice. */
  readonly routing = { arrivals: 0, replans: 0, switches: 0 };
  private readonly onLaneEnter: ((event: LaneEnterEvent) => void) | undefined;
  /** Ids are never reused, so a car that leaves can't be mistaken for one that arrives. */
  private nextAgentId = 0;
  /** Trip cars that left the road since `takeTripOutcomes` last ran. */
  private outcomes: TripOutcome[] = [];
  /** Trip cars whose trips can't go on this tick (no way to their destination). */
  private cancelled: number[] = [];
  /** What the last route `tripRoute` found costs, as its driver sees it, s. */
  private tripCost = 0;
  /** Seconds the last trip car to depart would take alone on the roads, its route as planned (C15). */
  departFreeS = 0;
  // Trips (A11): per zone, where its cars join and leave the road (null when
  // it has no road); per lane, its travel time for a car alone on the roads.
  private access!: (ZoneAccess | null)[];
  private laneFree!: Float64Array;

  // Lanes and signals, from the lane graph (replaced after edits).
  private laneIds!: string[];
  private laneLength!: Float64Array;
  private laneSpeed!: Float64Array;
  private laneIsConnector!: Uint8Array;
  private laneSuccessors!: Int32Array[];
  /** Connectors whose successor is this lane, for merge ordering. */
  private laneFeeders!: Int32Array[];
  private laneX!: Float64Array[];
  private laneY!: Float64Array[];
  private laneCumulative!: Float64Array[];
  private laneSignal!: Uint8Array;
  /** The tick each lane's signal last changed, for red-light runners. */
  private laneSignalSince!: Int32Array;
  private signals!: SignalTiming[];
  private signalledConnectors!: Int32Array;
  private connectorSignal!: Int32Array;
  /** Bit p is set when the connector is green in phase p of its signal. */
  private connectorPhases!: Uint32Array;
  private signalActivePhase!: Int32Array;
  private signalStage!: Uint8Array;
  /** The tick the active phase's amber began (meaningful in its amber and all-red). */
  private signalAmberStart!: Int32Array;
  private buckets!: number[][];
  private junctions!: JunctionTables;
  /** Per node, the front cars approaching it this tick (rebuilt every tick). */
  private waiting!: number[][];
  private laneWidth!: Float64Array;
  private lanePaths!: Path[];
  private roadOf!: (string | undefined)[];
  private groups!: LaneGroups;
  /** Per lane: 1 when it has a lane beside it running the same way. */
  private laneBeside!: Uint8Array;
  /** Per lane, the cars gliding out of it, which still take up room there (rebuilt every tick). */
  private ghosts!: number[][];
  // Routing (A10): moves between groups and their costs; groups worth driving
  // to (those with a way on); per lane, the smoothed speed of the cars on it
  // and the travel time it gives, and the speeds summed since the last refresh.
  private route!: RouteGraph;
  private readonly finder = new RouteFinder();
  private destinations!: Int32Array;
  private laneFlow!: Float64Array;
  private laneTime!: Float64Array;
  private flowSum!: Float64Array;
  private flowTicks!: Int32Array;
  // Congestion (A12): per lane and refresh slot, the speeds summed and the
  // car-ticks counted; the slot the next refresh fills; and per lane, the
  // LaneCongestion byte frames carry.
  private windowSum!: Float64Array;
  private windowTicks!: Int32Array;
  private windowSlot = 0;
  private laneCongestion!: Uint8Array;

  // Agents, indexed 0..agentCount-1, one column each in AGENT_COLUMNS. `agentId`
  // stays with a car when others are removed.
  private agentId!: Int32Array;
  /**
   * Who the driver is, apart from when its car set off: a fixed-fleet car's
   * place in the fleet, a trip's driver number from the demand. Ids are handed
   * out in the order cars pull out, which an edit changes; keys are not. So
   * everything that makes a driver (the speed it wants, its route bias, its
   * impatience, whether it is a chaos driver) comes from the key, and a replay
   * with edits meets the same drivers. Never negative.
   */
  private agentKey!: Int32Array;
  /** How many chaos numbers (`chance`) and place picks (`pick`) the driver has drawn so far. */
  private agentChances!: Int32Array;
  private agentPicks!: Int32Array;
  private agentLane!: Int32Array;
  private agentNext!: Int32Array;
  private agentS!: Float64Array;
  private agentV!: Float64Array;
  private agentAcc!: Float64Array;
  private agentDesired!: Float64Array;
  private agentLength!: Float64Array;
  // Approaching the next junction: tick of arrival and of the full stop (-1 if not yet),
  // whether it has committed to entering, and this tick's decision (1 = may enter).
  private agentArrivedAt!: Int32Array;
  private agentStoppedAt!: Int32Array;
  private agentCommitted!: Uint8Array;
  private agentGate!: Uint8Array;
  // Lane changes (A9). The group the car is heading for at the junction ahead
  // (-1 for none); the lane it is signalling toward (-1 for none), for how many
  // ticks, and where along that lane it would be; while gliding, the lane it is
  // leaving, ticks left, and its position there minus its position in the new
  // lane; and, for drawing only, the old lane's offset from the new.
  private agentTarget!: Int32Array;
  private agentChangeTo!: Int32Array;
  private agentChangeAge!: Int32Array;
  private agentChangeS!: Float64Array;
  private agentGlideFrom!: Int32Array;
  private agentGlideLeft!: Int32Array;
  private agentGlideDelta!: Float64Array;
  private agentGlideX!: Float64Array;
  private agentGlideY!: Float64Array;
  /** No new change before this tick. */
  private agentCalmUntil!: Int32Array;
  /** This tick, the car making room for that one to merge in front of it (-1 for none). */
  private agentYieldTo!: Int32Array;
  // Routing (A10): the group a car is driving to (-1 for none: it roams), its
  // route there (groups, from the one it was on when it planned) and its place
  // on it, and 1 for a fixed-fleet car, which picks a new random destination
  // on arrival (until A11's trips).
  private agentDest!: Int32Array;
  private agentStep!: Int32Array;
  private agentLoops!: Uint8Array;
  private agentPath: Int32Array[] = [];
  // Trips (A11): the caller's number for a trip car's trip and the zone it is
  // driving to (-1 for other cars); for a trip car `agentDest` is whichever of
  // that zone's access groups its route ends at.
  private agentTrip!: Int32Array;
  private agentDestZone!: Int32Array;
  /** Its `ChaosType`, fixed for the trip. */
  private agentChaos!: Uint8Array;
  /** Red-light runners: the connector they last decided about, and whether they run it. */
  private agentRunFor!: Int32Array;
  private agentRuns!: Uint8Array;
  /** Distracted drivers: when the next look-away starts, and when the current one ends. */
  private agentLookAt!: Int32Array;
  private agentLookUntil!: Int32Array;
  /** Breakdown drivers: the tick the car fails, and the tick it did (-1 before). */
  private agentBreakAt!: Int32Array;
  private agentBrokenAt!: Int32Array;
  /**
   * What let a runner's car go at the junction ahead, as its latest decision
   * there stands: 0 (the rules), RUNS_LIGHT or ROLLS_STOP. Entry reads it, so a
   * legal right on red after a full stop is never taken for running the red.
   */
  private agentRunning!: Uint8Array;
  /** The tick a runner last went through on red or rolled through a stop sign, for its emote and its risk. */
  private agentRanRedAt!: Int32Array;
  /** 1 when that run was through a stop sign rather than a red light, for the incident's cause. */
  private agentRanStop!: Uint8Array;
  /** The tick the car crashed (-1 if it hasn't); it stays where it is until cleared (A17). */
  private agentCrashedAt!: Int32Array;
  /** The tick the car last had a near-miss, braking hard for a chaos driver (A17). */
  private agentNearMissAt!: Int32Array;
  /** The last tick a speeder was over the limit (A17). */
  private agentSpeedingAt!: Int32Array;
  // Diagnostics (A27). None of these is read by the driving rules.
  /** Why the car's gate at the junction ahead is closed this tick (a `Held` code), and the id of the car it waits for (-1 for none). */
  private agentHeld!: Uint8Array;
  private agentHeldBy!: Int32Array;
  /** 1 when the car it waits for is itself moving (QUEUE_SPEED or faster): a held-up car leaves no gap either, but it isn't traffic. */
  private agentHeldMoving!: Uint8Array;
  /** Ticks spent in the queue (slower than QUEUE_SPEED) on the road it is on: its wait at the junction ahead. */
  private agentSlowTicks!: Int32Array;
  /** Of those, the ticks its lane's front car was held by a red light: its wait for its green. */
  private agentRedTicks!: Int32Array;
  /** The tick it last came to a stop (-1 while moving). */
  private agentStillSince!: Int32Array;
  /** The incident it crashed or broke down in (-1 for none). */
  private agentIncident!: Int32Array;
  /** 1 once a chaos driver has done something notable (C13): the app tints it from then on. */
  private agentSpotted!: Uint8Array;
  /** A chaos driver's record: reds run, stop signs rolled, near-misses caused. */
  private agentRedsRun!: Int32Array;
  private agentStopsRolled!: Int32Array;
  private agentNearMisses!: Int32Array;
  /** Its speed smoothed over about a minute (m/s): under STUCK_PACE, the gridlock meter counts it as stuck (A28). */
  private agentPace!: Float64Array;
  private agentJoinTick!: Int32Array;
  private agentJoinFree!: Float64Array;
  /** Its `AgentKind` (A19: cars, tow trucks and road crews so far). */
  private agentKind!: Uint8Array;
  /** A tow truck's or road crew's job, an index into `jobs`; -1 for everyone else. */
  private agentJob!: Int32Array;
  /** What a tow truck or road crew is doing, a `Work` value. */
  private agentWork!: Uint8Array;
  /** The tick its work at the scene ends; -1 when not at work. */
  private agentWorkUntil!: Int32Array;
  /** Crashes since the start, for the "no crashes" goal. */
  crashCount = 0;
  /** What `mayEnter` last stopped at, for which car, and whether that car was moving: copied to the columns above. */
  private heldWhy = 0;
  private heldBy = -1;
  private heldMoving = 0;
  // Per approach lane and refresh slot (DIAG windows, like congestion's): ticks
  // its front car was a starved left turn, was held with no room past the
  // junction, or waited at red while another road's green went unused; and the
  // waits (ticks) of the cars that left it, in all and at red, summed and
  // counted. `diagSpillFrom` is the node the queue past the junction comes
  // from when that is certain (-1 otherwise).
  private diagStarved!: Int32Array;
  private diagSpill!: Int32Array;
  private diagWastedRed!: Int32Array;
  private diagWaitSum!: Int32Array;
  private diagRedSum!: Int32Array;
  private diagWaitCount!: Int32Array;
  private diagSpillFrom!: Int32Array;
  private diagSlot = 0;
  /** Per lane: cars in its queue this tick, and how long they have waited for their green so far, on average, s (-1 with fewer than LONG_RED_MIN_CARS). */
  private laneQueued!: Int32Array;
  private laneQueueRedS!: Float64Array;
  /** Per lane and refresh slot: cars that gave up signalling for the lane and missed their turn, when it had no room for one more. */
  private diagOverflow!: Int32Array;
  /** Per node: its id, its control, the road lanes arriving at it, whether three or more roads meet there, and whether a car is crossing it this tick. */
  private nodeIds: string[] = [];
  private nodeControls: IntersectionControl[] = [];
  private nodeApproaches: number[][] = [];
  private nodeIsJunction!: Uint8Array;
  private nodeServed!: Uint8Array;
  /** Per node: whether any of its movements has a green this tick. */
  private nodeGreen!: Uint8Array;
  /** Per node: its cause as of the last refresh. Pins and inspect both read this, so they always agree (C12). */
  private nodeCause: (JunctionCause | null)[] = [];
  /** The junctions flagged for hint pins as of the last refresh, worst first (at most MAX_HINT_PINS). */
  private pins: HintPin[] = [];

  /** agentCommitted as it stood at the start of this tick's junction decisions. */
  private committedBefore = new Uint8Array(0);
  private gapOut = Number.POSITIVE_INFINITY;
  private rateOut = 0;
  // Scratch results: a point and direction from locate(), a projection, and neighbours().
  private px = 0;
  private py = 0;
  private pdx = 0;
  private pdy = 0;
  private readonly projection = { s: 0, d2: 0 };
  private ahead = -1;
  private aheadS = 0;
  private behind = -1;
  private behindS = 0;

  constructor(
    graph: LaneGraph,
    seed: number,
    requestedAgents: number,
    options: SimulationOptions = {},
  ) {
    this.idm = options.idm ?? DEFAULT_IDM;
    this.chaos = new ChaosDice(options.chaos ?? NO_CHAOS);
    this.speederIdm = speederIdm(this.idm);
    this.breakdownClearTicks = Math.round(
      (BREAKDOWN_CLEAR_GAME_S / (options.clockScale ?? 1)) * SIM_TICK_HZ,
    );
    this.crashClearTicks = Math.round(
      (CRASH_CLEAR_GAME_S / (options.clockScale ?? 1)) * SIM_TICK_HZ,
    );
    this.towWorkTicks = Math.round((TOW_WORK_GAME_S / (options.clockScale ?? 1)) * SIM_TICK_HZ);
    this.crewWorkTicks = Math.round((CREW_WORK_GAME_S / (options.clockScale ?? 1)) * SIM_TICK_HZ);
    this.rules = options.rules ?? ON_V1;
    checkSupported(this.rules);
    // `per_sign` allows it too; C7's per-approach signs come with A24.
    this.rightOnRed = this.rules.intersections.rightOnRed !== 'banned';
    this.onLaneEnter = options.onLaneEnter;
    this.seed = seed;
    this.rng = createPrng(seed);
    this.loadGraph(graph);
    const n = this.laneIds.length;

    // Spawn vehicles on road lanes, spaced apart, in seeded random order.
    const roadLanes: number[] = [];
    for (let i = 0; i < n; i++) {
      if (!this.laneIsConnector[i] && this.laneLength[i]! > CAR_LENGTH_M + 1) roadLanes.push(i);
    }
    const occupied: number[][] = Array.from({ length: n }, () => []);
    const spawnLane: number[] = [];
    const spawnS: number[] = [];
    for (let a = 0; a < requestedAgents && roadLanes.length > 0; a++) {
      for (let attempt = 0; attempt < SPAWN_ATTEMPTS; attempt++) {
        const lane = roadLanes[this.rng.int(roadLanes.length)]!;
        const s = this.rng.range(CAR_LENGTH_M, this.laneLength[lane]!);
        if (occupied[lane]!.every((other) => Math.abs(other - s) >= SPAWN_SPACING_M)) {
          occupied[lane]!.push(s);
          spawnLane.push(lane);
          spawnS.push(s);
          break;
        }
      }
    }

    const count = spawnLane.length;
    this.allocateAgents(count);
    this.agentId = Int32Array.from({ length: count }, (_, i) => i);
    this.agentKey = this.agentId.slice();
    this.nextAgentId = count;
    this.agentLane = Int32Array.from(spawnLane);
    this.agentS = Float64Array.from(spawnS);
    this.agentPath = Array.from({ length: count }, () => NO_ROUTE);
    // The fixed fleet drives to random destinations, one after another (decided 2026-10-29).
    this.agentLoops.fill(1);
    for (let i = 0; i < count; i++) {
      this.agentDesired[i] = this.rng.range(DESIRED_SPEED_MIN, DESIRED_SPEED_MAX);
      // Its time toward the junction ahead starts now, from where it stands (C12).
      this.agentJoinFree[i] = this.freeAhead(this.agentLane[i]!, this.agentS[i]!);
      this.assignChaos(i);
      this.reroute(i, true);
      this.agentNext[i] = this.nextToward(this.agentLane[i]!, this.agentTarget[i]!);
    }
  }

  get laneCount(): number {
    return this.laneIds.length;
  }

  get agentCount(): number {
    return this.agentLane.length;
  }

  /**
   * Put a car on lane `laneId`, `s` metres along it (its front bumper). Given
   * `toLaneId`, it drives by the fastest route to that lane's road, arriving
   * as it reaches it, and then roams. Otherwise it heads for `nextId` when
   * given (a successor of the lane); else for road `exitRoadId` at the junction
   * ahead, changing lanes to reach it if it must; else a seeded choice; and
   * roams after that. Returns its stable id. Tests place cars this way; trip
   * demand (A11) will spawn them this way too.
   */
  addAgent(
    laneId: string,
    s: number,
    options: {
      v?: number;
      nextId?: string;
      exitRoadId?: string;
      toLaneId?: string;
      desired?: number;
      /** Make it a breakdown driver whose car fails at this tick (A16), when chaos is on. */
      breaksDownAt?: number;
      /** Make it a chaos driver of this `ChaosType` (A17 tests). */
      chaos?: number;
      /** Start it mid lane change, just leaving this lane beside its own (A17 tests). */
      glidingFrom?: string;
    } = {},
  ): number {
    const lane = this.laneIds.indexOf(laneId);
    if (lane < 0) throw new RangeError(`No lane "${laneId}"`);
    const dest =
      options.toLaneId === undefined
        ? -1
        : (this.groups.group[this.laneIds.indexOf(options.toLaneId)] ?? -1);
    if (options.toLaneId !== undefined && dest < 0) {
      throw new RangeError(`No road lane "${options.toLaneId}"`);
    }
    const next = options.nextId === undefined ? undefined : this.laneIds.indexOf(options.nextId);
    if (next !== undefined && !this.laneSuccessors[lane]!.includes(next)) {
      throw new RangeError(`"${options.nextId}" doesn't follow "${laneId}"`);
    }
    let target: number;
    if (next !== undefined) {
      target = this.targetVia(next);
    } else if (options.exitRoadId !== undefined) {
      target = this.exitOnto(lane, options.exitRoadId);
      if (target < 0) {
        throw new RangeError(`"${laneId}" doesn't lead to road "${options.exitRoadId}"`);
      }
    } else {
      // The new driver's first place pick; its count starts after it.
      target = this.chooseTarget(lane, () => this.pickFor(this.nextAgentId, 0));
    }
    const id = this.nextAgentId++;
    const values: Partial<Record<AgentColumn, number>> = {
      agentId: id,
      agentKey: id,
      agentPicks: 1,
      agentLane: lane,
      agentNext: next ?? this.nextToward(lane, target),
      agentTarget: target,
      agentS: s,
      agentV: options.v ?? 0,
      agentDesired: options.desired ?? 1,
      agentDest: dest,
      agentJoinTick: this.tick,
      agentJoinFree: this.freeAhead(lane, s),
      ...(options.breaksDownAt === undefined
        ? {}
        : { agentChaos: ChaosType.breakdown, agentBreakAt: options.breaksDownAt }),
      ...(options.chaos === undefined ? {} : { agentChaos: options.chaos }),
      ...(options.glidingFrom === undefined
        ? {}
        : {
            agentGlideFrom: this.laneIds.indexOf(options.glidingFrom),
            agentGlideLeft: GLIDE_TICKS,
          }),
    };
    const columns = this.columns();
    for (const [name, , initial] of AGENT_COLUMNS) {
      columns[name] = append(columns[name], values[name] ?? initial);
    }
    this.agentPath.push(NO_ROUTE);
    const k = this.agentCount - 1;
    if (dest >= 0 && this.groups.group[lane]! >= 0) {
      this.reroute(k, true);
      this.agentNext[k] = this.nextToward(lane, this.agentTarget[k]!);
    }
    return id;
  }

  /**
   * A car for trip number `trip` pulls out from rest at zone `fromZone`'s
   * access point, bound for zone `toZone`'s, in whichever direction its route
   * there is quicker that has a safe gap. Returns its id; DEPART_WAIT when
   * neither direction has a gap the car behind can stop for comfortably (try
   * again later); DEPART_IMPOSSIBLE when a zone has no road or no route joins
   * them. The car leaves the road when it reaches `toZone`'s access point.
   * `driverNo` says who drives it (see `agentKey`): the same number gives the
   * same driver whenever the car gets to pull out. Omitted: the trip number.
   */
  depart(fromZone: number, toZone: number, trip: number, driverNo: number = trip): number {
    const from = this.access[fromZone];
    const to = this.access[toZone];
    if (!from || !to) return DEPART_IMPOSSIBLE;
    const id = this.nextAgentId;
    const driver = driverKey(this.seed, driverNo);
    const ways: { k: number; path: Int32Array; cost: number }[] = [];
    from.groups.forEach((g, k) => {
      if (from.inward !== undefined && k !== from.inward) return;
      const lane = from.lanes[k]!;
      const path = this.tripRoute(g, from.shares[k]!, toZone, driver);
      // Counting only the part of its first lane still ahead of it.
      if (path) {
        ways.push({ k, path, cost: this.tripCost - from.shares[k]! * this.laneTime[lane]! });
      }
    });
    if (ways.length === 0) return DEPART_IMPOSSIBLE;
    ways.sort((a, b) => a.cost - b.cost || a.k - b.k);
    for (const { k, path } of ways) {
      const lane = from.lanes[k]!;
      const at = from.shares[k]! * this.laneLength[lane]!;
      if (!this.roomAt(lane, at)) continue;
      const end = to.groups.indexOf(path.at(-1)!);
      const target = path[1] ?? -1;
      const wants = keyedRandom(mix(this.seed ^ DESIRED_SEED_SALT, driverNo), 0);
      const values: Partial<Record<AgentColumn, number>> = {
        agentId: id,
        agentKey: driverNo,
        agentLane: lane,
        agentNext: this.nextToward(lane, target),
        agentTarget: target,
        agentS: at,
        agentDesired: DESIRED_SPEED_MIN + wants * (DESIRED_SPEED_MAX - DESIRED_SPEED_MIN),
        agentDest: path.at(-1)!,
        agentTrip: trip,
        agentDestZone: toZone,
        agentJoinTick: this.tick,
        agentJoinFree: this.freeAhead(lane, at),
      };
      const columns = this.columns();
      for (const [name, , initial] of AGENT_COLUMNS) {
        columns[name] = append(columns[name], values[name] ?? initial);
      }
      this.agentPath.push(path);
      this.nextAgentId++;
      this.assignChaos(this.agentCount - 1);
      // Its route alone on the roads, from where it joins to where it leaves,
      // and the time lost getting up to speed.
      this.departFreeS =
        freeTime(this.groups, this.route, path) -
        from.shares[k]! * this.laneFree[lane]! +
        to.shares[end]! * this.laneFree[to.lanes[end]!]! +
        this.laneSpeed[lane]! / (2 * this.idm.maxAccel);
      return id;
    }
    return DEPART_WAIT;
  }

  /**
   * Driver `i`'s next chaos number in [0, 1): from the seed, its key and how
   * many it has drawn, never from a stream the cars share. Who is a chaos
   * driver and every chance one takes come from here (decision 29).
   */
  private chance(i: number): number {
    const key = mix(this.seed ^ CHAOS_SEED_SALT, this.agentKey[i]!);
    return keyedRandom(key, this.agentChances[i]!++);
  }

  /** A chaos number scaled to [min, max). */
  private chanceIn(i: number, min: number, max: number): number {
    return min + this.chance(i) * (max - min);
  }

  /** The `n`-th place pick in [0, 1) of the driver with key `driverNo`. */
  private pickFor(driverNo: number, n: number): number {
    return keyedRandom(mix(this.seed ^ PICK_SEED_SALT, driverNo), n);
  }

  /**
   * Make new car `i` a chaos driver, or not (A16), from its own chaos numbers
   * alone: a speeder wants more than the limit, a distracted driver gets its
   * first look-away, a breakdown driver the tick its car will fail.
   */
  private assignChaos(i: number): void {
    if (!this.chaos.on) return;
    const one = this.chance(i);
    const type = this.chaos.pick(one, this.chance(i));
    this.agentChaos[i] = type;
    if (type === ChaosType.speeder) {
      this.agentDesired[i] = this.chanceIn(i, SPEEDER_DESIRED_MIN, SPEEDER_DESIRED_MAX);
    } else if (type === ChaosType.laneWeaver) {
      this.agentDesired[i] = this.chanceIn(i, WEAVER_DESIRED_MIN, WEAVER_DESIRED_MAX);
    } else if (type === ChaosType.distracted) {
      this.agentLookAt[i] = this.tick + Math.round(this.chanceIn(i, 0, LOOK_AWAY_EVERY_MAX));
    } else if (type === ChaosType.breakdown) {
      this.agentBreakAt[i] =
        this.tick + Math.round(this.chanceIn(i, BREAKDOWN_AFTER_MIN, BREAKDOWN_AFTER_MAX));
    }
  }

  /** Agent `i`'s chaos type (A16), a `ChaosType` value. */
  chaosOf(i: number): number {
    return this.agentChaos[i]!;
  }

  /** Whether agent `i` has broken down (A16). */
  isBrokenDown(i: number): boolean {
    return this.agentBrokenAt[i]! >= 0;
  }

  /**
   * Chaos moves that start by the clock (A16): a distracted driver's
   * look-aways, and a breakdown driver's car failing on a road lane where it
   * can stop before the junction (never inside one, never coasting into one,
   * never mid lane change; it waits until it can).
   */
  private updateChaos(): void {
    if (!this.chaos.on) return;
    for (let i = 0; i < this.agentCount; i++) {
      const type = this.agentChaos[i];
      if (type === ChaosType.speeder && this.agentV[i]! > this.laneSpeed[this.agentLane[i]!]!) {
        this.agentSpeedingAt[i] = this.tick;
        // Fast enough to show the speeding emote: the driver is spotted (C13).
        if (this.agentV[i]! > this.laneSpeed[this.agentLane[i]!]! * SPEEDING_EMOTE_SHARE) {
          this.agentSpotted[i] = 1;
        }
      }
      if (type === ChaosType.distracted && this.tick >= this.agentLookAt[i]!) {
        this.agentSpotted[i] = 1;
        this.agentLookUntil[i] =
          this.tick + Math.round(this.chanceIn(i, LOOK_AWAY_FOR_MIN, LOOK_AWAY_FOR_MAX));
        this.agentLookAt[i] =
          this.agentLookUntil[i]! +
          Math.round(this.chanceIn(i, LOOK_AWAY_EVERY_MIN, LOOK_AWAY_EVERY_MAX));
      } else if (
        type === ChaosType.breakdown &&
        this.agentBrokenAt[i]! < 0 &&
        this.agentCrashedAt[i]! < 0 &&
        this.agentBreakAt[i]! >= 0 &&
        this.tick >= this.agentBreakAt[i]! &&
        !this.laneIsConnector[this.agentLane[i]!] &&
        !this.agentCommitted[i] &&
        this.agentGlideLeft[i] === 0 &&
        this.stopsBeforeEnd(i)
      ) {
        this.agentBrokenAt[i] = this.tick;
        this.agentSpotted[i] = 1;
        this.cancelChange(i);
        this.agentIncident[i] = this.emit({
          kind: 'breakdown',
          cause: 'mechanical_failure',
          tick: this.tick,
          ...this.placeOf(i),
          agentIds: [this.agentId[i]!],
          laneIds: [this.laneIds[this.agentLane[i]!]!],
        });
        this.callTow(this.agentIncident[i]!, 'mechanical_failure', false);
      }
    }
  }

  /**
   * Whether red-light runner `i` goes through the amber or red at connector
   * `c` without looking. It decides once per light, from its chaos numbers,
   * and runs about one in three; a red only in its first RUN_RED_TICKS.
   */
  private runsLight(i: number, c: number, light: number): boolean {
    if (this.agentChaos[i] !== ChaosType.redLightRunner) return false;
    if (this.agentRunFor[i] !== c) {
      this.agentRunFor[i] = c;
      this.agentRuns[i] = this.chance(i) < RUN_SHARE ? 1 : 0;
    }
    if (!this.agentRuns[i]) return false;
    if (light === LaneSignal.amber) return true;
    return this.tick - this.laneSignalSince[c]! <= RUN_RED_TICKS;
  }

  /**
   * Whether red-light runner `i` rolls through the stop sign at connector `c`
   * without stopping or looking. The same driver who runs reds, with the same
   * chance: it decides once per junction, from its chaos numbers. Give-way
   * signs aren't rolled (that would be a failure to yield, not a cause yet).
   */
  private rollsThrough(i: number, c: number): boolean {
    if (this.agentChaos[i] !== ChaosType.redLightRunner) return false;
    if (this.agentRunFor[i] !== c) {
      this.agentRunFor[i] = c;
      this.agentRuns[i] = this.chance(i) < RUN_SHARE ? 1 : 0;
    }
    return this.agentRuns[i] === 1;
  }

  /** Whether car `i`, slowing at BREAKDOWN_DECEL, stops short of its lane's end (with room to spare). */
  private stopsBeforeEnd(i: number): boolean {
    const v = this.agentV[i]!;
    const room = this.laneLength[this.agentLane[i]!]! - this.agentS[i]! - STOP_LINE_BUFFER_M;
    return (v * v) / (2 * BREAKDOWN_DECEL) + v * DT < room;
  }

  /** Incidents happen only where there are chaos drivers (decision 2). */
  private get incidentsOn(): boolean {
    return this.chaos.on;
  }

  /** Incident events since the last call (C8), oldest first. */
  takeIncidents(): IncidentEvent[] {
    const out = this.incidentsOut;
    this.incidentsOut = [];
    return out;
  }

  /** Seconds a car alone takes over what is left of `lane` past `s`, at its limit (C12's baseline). */
  private freeAhead(lane: number, s: number): number {
    const length = this.laneLength[lane]!;
    return length > 0 ? (Math.max(0, length - s) / length) * this.laneFree[lane]! : 0;
  }

  /**
   * Car `i` leaves junction `node` this tick: its time from
   * joining the road before it (or setting off) counts for that junction, and
   * its time on the next road starts now.
   */
  private leaveJunction(i: number, node: string): void {
    const entry = this.delaysOut.get(node) ?? { trips: 0, ticks: 0, freeS: 0 };
    this.delaysOut.set(node, entry);
    entry.trips++;
    // At least a tick, so every trip takes some time (C12).
    const ticks = Math.max(1, this.tick - this.agentJoinTick[i]!);
    entry.ticks += ticks;
    entry.freeS += Math.min(this.agentJoinFree[i]!, ticks / SIM_TICK_HZ);
    this.agentJoinTick[i] = this.tick;
    this.agentJoinFree[i] = 0;
  }

  /**
   * The trips that left each junction since the last call (C12, for the
   * result chip), by node id in order; junctions no trip left are absent.
   */
  takeJunctionDelays(): JunctionDelay[] {
    const out = [...this.delaysOut]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([nodeId, { trips, ticks, freeS }]) => {
        const throughS = ticks / SIM_TICK_HZ;
        return { nodeId, trips, throughS, delayS: Math.max(0, throughS - freeS) };
      });
    this.delaysOut.clear();
    return out;
  }

  /**
   * Cars the gridlock meter counts as stuck (A28): their speed, smoothed over
   * about a minute, is under STUCK_PACE. Wrecks, broken-down cars, and tow
   * trucks and road crews (A19) are left out; the cars held up behind them
   * are not.
   */
  get stuckCount(): number {
    let stuck = 0;
    for (let i = 0; i < this.agentCount; i++) {
      if (
        this.agentPace[i]! < STUCK_PACE &&
        this.agentCrashedAt[i]! < 0 &&
        this.agentBrokenAt[i]! < 0 &&
        this.agentJob[i]! < 0
      ) {
        stuck++;
      }
    }
    return stuck;
  }

  /** Whether agent `i` has crashed (A17). */
  isCrashed(i: number): boolean {
    return this.agentCrashedAt[i]! >= 0;
  }

  /** Where agent `i` is, for an event: its centre, and the road or junction of its lane. */
  private placeOf(i: number): { x: number; y: number; roadId?: string; nodeId?: string } {
    const lane = this.agentLane[i]!;
    this.locate(lane, Math.max(0, this.agentS[i]! - this.agentLength[i]! / 2));
    const place: { x: number; y: number; roadId?: string; nodeId?: string } = {
      x: this.px,
      y: this.py,
    };
    const road = this.laneRoadId[lane];
    const node = this.laneNodeId[lane];
    if (road !== undefined) place.roadId = road;
    if (node !== undefined) place.nodeId = node;
    return place;
  }

  /** Record an incident event (C8); a first event starts its own incident. Returns its id. */
  private emit(event: Omit<IncidentEvent, 'id' | 'incidentId'>, incidentId?: number): number {
    const id = this.nextIncidentId++;
    this.incidentsOut.push({ ...event, id, incidentId: incidentId ?? id });
    return id;
  }

  /**
   * Car `i` braking at `acc` for the car `gapAgent` set: a near-miss when
   * one of the two is a chaos driver, the braking is an emergency stop, and
   * less than NEAR_MISS_S is left to spare (decision 2).
   */
  private noteNearMiss(i: number, acc: number): void {
    const j = this.gapAgent;
    if (j < 0 || acc > -NEAR_MISS_BRAKE || this.rateOut <= 0) return;
    if (this.agentCrashedAt[j]! >= 0) return;
    // Braking for a chaos driver's move ahead or cutting in, or a chaos driver braking late behind.
    const risk = this.takingRisk(j) ? j : this.takingRisk(i) ? i : -1;
    if (risk < 0) return;
    const spare = Math.max(0, this.gapOut) / this.rateOut;
    if (spare < NEAR_MISS_S) this.recordNearMiss(risk, risk === j ? i : j, spare);
  }

  /** Why chaos driver `i`'s move caused an incident: a runner's last run names a light or a stop sign. */
  private causeFor(i: number): IncidentCause {
    return causeOf(this.agentChaos[i]!, this.agentRanStop[i] === 1);
  }

  /** A near-miss between chaos driver `risk` and `other`, at most once per cooldown for either. */
  private recordNearMiss(risk: number, other: number, spareS: number): void {
    for (const k of [risk, other]) {
      const last = this.agentNearMissAt[k]!;
      if (last >= 0 && this.tick - last < NEAR_MISS_COOLDOWN_TICKS) return;
    }
    this.agentNearMissAt[risk] = this.tick;
    this.agentNearMissAt[other] = this.tick;
    this.agentSpotted[risk] = 1;
    this.agentNearMisses[risk]!++;
    const incident = this.emit({
      kind: 'near_miss',
      cause: this.causeFor(risk),
      chaosType: CHAOS_NAMES[this.agentChaos[risk]!]!,
      tick: this.tick,
      ...this.placeOf(risk),
      agentIds: [this.agentId[risk]!, this.agentId[other]!],
      spareS: Math.round(spareS * 100) / 100,
      speedKmh: Math.round(this.agentV[risk]! * 3.6),
      limitKmh: Math.round(this.laneSpeed[this.agentLane[risk]!]! * 3.6),
    });
    // Both cars link to it from their cards until a later incident takes its
    // place; a wreck or a broken-down car keeps the link to its own.
    for (const k of [risk, other]) {
      // A responder keeps the link to the incident it was called to (A19).
      if (this.agentBrokenAt[k]! < 0 && this.agentCrashedAt[k]! < 0 && this.agentJob[k]! < 0) {
        this.agentIncident[k] = incident;
      }
    }
  }

  /**
   * Cars that touch (A17): a follower's front past its leader's rear in one
   * lane (counting a car still gliding out of it), or two cars in a
   * junction whose shared stretch both are in with centres closer than
   * CONTACT_M. A car approaching that stretch within NEAR_MISS_S of a chaos
   * driver inside it has a near-miss.
   */
  private detectCrashes(): void {
    if (!this.incidentsOn) return;
    this.fillBuckets();
    const s = this.agentS;
    const length = this.agentLength;
    for (let lane = 0; lane < this.laneCount; lane++) {
      const bucket = this.buckets[lane]!;
      for (let k = 1; k < bucket.length; k++) {
        const ahead = bucket[k - 1]!;
        if (s[ahead]! - length[ahead]! - s[bucket[k]!]! < 0) this.touch(ahead, bucket[k]!);
      }
      const ghosts = this.ghosts[lane]!;
      for (let g = 0; g < ghosts.length; g++) {
        const j = ghosts[g]!;
        const at = s[j]! + this.agentGlideDelta[j]!;
        for (let k = 0; k < bucket.length; k++) {
          const c = bucket[k]!;
          if (c !== j && s[c]! > at - length[j]! && s[c]! - length[c]! < at) this.touch(j, c);
        }
      }
    }
    const J = this.junctions;
    for (let c = 0; c < this.laneCount; c++) {
      if (!this.laneIsConnector[c] || this.buckets[c]!.length === 0) continue;
      const conflicts = J.conflicts[c]!;
      for (let k = 0; k < conflicts.length; k++) {
        const b = conflicts[k]!;
        const theirs = this.buckets[b]!;
        if (theirs.length === 0) continue;
        const theirsIn = J.conflictTheirsIn[c]![k]!;
        const theirsOut = J.conflictTheirsOut[c]![k]!;
        for (const i of this.buckets[c]!) {
          if (
            s[i]! <= J.conflictMineIn[c]![k]! ||
            s[i]! - length[i]! >= J.conflictMineOut[c]![k]!
          ) {
            continue;
          }
          for (const j of theirs) {
            if (s[j]! > theirsIn && s[j]! - length[j]! < theirsOut) {
              if (this.closerThan(i, j, CONTACT_M)) this.touch(i, j);
            } else if (s[j]! <= theirsIn) {
              this.closeCall(i, j, theirsIn - s[j]!);
            }
          }
          // The front car still on its way into that path's connector.
          if (this.agentCrashedAt[i]! >= 0 || !this.takingRisk(i)) continue;
          const feeders = this.laneFeeders[b]!;
          for (let f = 0; f < feeders.length; f++) {
            const front = this.buckets[feeders[f]!]![0];
            if (front === undefined || this.agentNext[front] !== b) continue;
            this.closeCall(i, front, this.laneLength[feeders[f]!]! - s[front]! + theirsIn);
          }
        }
      }
    }
  }

  /**
   * Chaos driver `i`, taking its risky move, is in the stretch car `j` is
   * `distance` metres from: a near-miss when `j`, still moving, would be
   * there within NEAR_MISS_S.
   */
  private closeCall(i: number, j: number, distance: number): void {
    if (this.agentCrashedAt[i]! >= 0 || !this.takingRisk(i)) return;
    const v = this.agentV[j]!;
    if (v <= 1 || this.agentCrashedAt[j]! >= 0) return;
    const spare = distance / v;
    if (spare < NEAR_MISS_S) this.recordNearMiss(i, j, spare);
  }

  /** Whether the centres of cars `a` and `b` are closer than `metres`. */
  private closerThan(a: number, b: number, metres: number): boolean {
    this.locate(this.agentLane[a]!, Math.max(0, this.agentS[a]! - this.agentLength[a]! / 2));
    const ax = this.px;
    const ay = this.py;
    this.locate(this.agentLane[b]!, Math.max(0, this.agentS[b]! - this.agentLength[b]! / 2));
    const dx = this.px - ax;
    const dy = this.py - ay;
    return dx * dx + dy * dy < metres * metres;
  }

  /**
   * Cars `a` and `b` touched. Normal drivers never crash (decision 2): it is a
   * crash only when one of them is in the middle of a risky move. A car that
   * isn't, running into a wreck already there, joins that wreck with no
   * incident of its own.
   */
  private touch(a: number, b: number): void {
    // Tow trucks and road crews drive carefully and never crash (A19): a
    // responder that became a wreck would leave its own call unanswered.
    if (this.agentJob[a]! >= 0 || this.agentJob[b]! >= 0) return;
    const wreckA = this.agentCrashedAt[a]! >= 0;
    const wreckB = this.agentCrashedAt[b]! >= 0;
    if (wreckA && wreckB) return;
    const riskA = !wreckA && this.takingRisk(a);
    const riskB = !wreckB && this.takingRisk(b);
    if (riskA || riskB) {
      const risk = riskA ? a : b;
      this.crash(risk, risk === a ? b : a);
    } else if (wreckA !== wreckB) {
      // It joins the wreck's incident: its card links to the same crash.
      const wreck = wreckA ? a : b;
      const joiner = wreckA ? b : a;
      this.agentIncident[joiner] = this.agentIncident[wreck]!;
      this.stopDead(joiner);
    }
  }

  /**
   * Whether chaos driver `i` is taking its risky move right now: a speeder
   * over the limit, a weaver mid lane change, a runner just through a red or
   * a stop sign, a
   * distracted driver looking away (or just looking back), a blocker inside
   * the junction. A breakdown driver is a hazard, never the risk-taker.
   */
  private takingRisk(i: number): boolean {
    switch (this.agentChaos[i]) {
      case ChaosType.speeder: {
        // Over the limit now, or braking from it (too fast to stop comfortably).
        if (this.agentV[i]! > this.laneSpeed[this.agentLane[i]!]!) return true;
        const at = this.agentSpeedingAt[i]!;
        return at >= 0 && this.tick - at < RISK_AFTER_SPEEDING_TICKS;
      }
      case ChaosType.laneWeaver:
        return this.agentGlideLeft[i]! > 0;
      case ChaosType.redLightRunner: {
        const ran = this.agentRanRedAt[i]!;
        return ran >= 0 && this.tick - ran < RISK_AFTER_RED_TICKS;
      }
      case ChaosType.distracted:
        return this.agentLookUntil[i]! + LATE_REACTION_TICKS > this.tick;
      case ChaosType.blocker:
        return this.laneIsConnector[this.agentLane[i]!] === 1;
      default:
        return false;
    }
  }

  /**
   * Chaos driver `risk`, taking its risky move, hit `other` (A17): both stop
   * where they are, blocking their lanes, including the one a car mid lane
   * change is still gliding out of.
   */
  private crash(risk: number, other: number): void {
    const lanes = new Set<string>();
    for (const k of [risk, other]) {
      lanes.add(this.laneIds[this.agentLane[k]!]!);
      const from = this.agentGlideFrom[k]!;
      if (from >= 0) lanes.add(this.laneIds[from]!);
    }
    this.agentSpotted[risk] = 1;
    this.crashCount++;
    const cause = this.causeFor(risk);
    const incident = this.emit({
      kind: 'crash',
      cause,
      chaosType: CHAOS_NAMES[this.agentChaos[risk]!]!,
      tick: this.tick,
      ...this.placeOf(risk),
      agentIds: [this.agentId[risk]!, this.agentId[other]!],
      laneIds: [...lanes],
      injury: this.chance(risk) < CRASH_INJURY_SHARE,
      speedKmh: Math.round(this.agentV[risk]! * 3.6),
      limitKmh: Math.round(this.laneSpeed[this.agentLane[risk]!]! * 3.6),
    });
    this.agentIncident[risk] = incident;
    this.agentIncident[other] = incident;
    this.stopDead(risk);
    this.stopDead(other);
    this.callTow(incident, cause, true);
  }

  /** Car `i` becomes a wreck where it is, mid lane change or not (its glide freezes). */
  private stopDead(i: number): void {
    if (this.agentCrashedAt[i]! >= 0) return;
    this.agentCrashedAt[i] = this.tick;
    this.agentV[i] = 0;
    this.agentAcc[i] = 0;
    this.cancelChange(i);
  }

  // ---- Tow trucks and road crews (A19) ----

  /** Agent `i` stands where it is and blocks its lane: a wreck, a broken-down car, or a responder at work. */
  private standing(i: number): boolean {
    return (
      this.agentCrashedAt[i]! >= 0 ||
      this.agentBrokenAt[i]! >= 0 ||
      this.agentWork[i] === Work.onScene
    );
  }

  /** The wrecks (or the broken-down car) of incident `incident` still on the road, by agent index. */
  private wrecksOf(incident: number): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.agentCount; i++) {
      if (
        this.agentIncident[i] === incident &&
        (this.agentCrashedAt[i]! >= 0 || this.agentBrokenAt[i]! >= 0)
      ) {
        out.push(i);
      }
    }
    return out;
  }

  /**
   * Where a responder to incident `incident` stops: on a road lane, just
   * behind its rearmost wreck (`behind`), or where that wreck's front is (a
   * road crew, once the wreck is gone). A wreck inside a junction is reached
   * from the road into its movement, at the stop line. Null when the incident
   * has no wreck left.
   */
  private sceneOf(incident: number, behind: boolean): { lane: number; s: number } | null {
    const wrecks = this.wrecksOf(incident);
    let best: { lane: number; s: number; share: number } | null = null;
    for (const i of wrecks) {
      const lane = this.agentLane[i]!;
      if (this.laneIsConnector[lane]) continue;
      const length = this.laneLength[lane]!;
      const s = behind ? this.agentS[i]! - this.agentLength[i]! - SCENE_GAP_M : this.agentS[i]!;
      const at = Math.min(Math.max(s, Math.min(SCENE_MIN_S_M, length)), length);
      if (!best || at / length < best.share) best = { lane, s: at, share: at / length };
    }
    if (best) return { lane: best.lane, s: best.s };
    for (const i of wrecks) {
      // The road lane whose end leads into the wreck's movement (rare enough to search for).
      const movement = this.agentLane[i]!;
      let feeder = -1;
      for (let l = 0; l < this.laneCount && feeder < 0; l++) {
        if (!this.laneIsConnector[l] && this.laneSuccessors[l]!.includes(movement)) feeder = l;
      }
      if (feeder < 0) continue;
      const length = this.laneLength[feeder]!;
      return {
        lane: feeder,
        s: Math.max(Math.min(SCENE_MIN_S_M, length), length - STOP_LINE_BUFFER_M),
      };
    }
    return null;
  }

  /**
   * Incident `incident` calls a tow truck (decision 8). A crash leaves debris
   * for a road crew one time in three, from the seed and the incident alone.
   */
  private callTow(incident: number, cause: IncidentCause, crash: boolean): void {
    const scene = this.sceneOf(incident, true);
    if (!scene) return;
    const crewAfter =
      crash && keyedRandom(mix(this.seed ^ CREW_SEED_SALT, incident), 0) < CREW_SHARE;
    this.addJob(incident, 'tow_truck', cause, scene, crewAfter);
  }

  private addJob(
    incident: number,
    responder: ResponderKind,
    cause: IncidentCause,
    scene: { lane: number; s: number },
    crewAfter: boolean,
  ): void {
    const job: ResponderJob = {
      incident,
      responder,
      cause,
      sceneLaneId: this.laneIds[scene.lane]!,
      sceneLane: scene.lane,
      sceneS: scene.s,
      place: this.placeAt(scene.lane, scene.s),
      state: 'waiting',
      yard: '',
      agentId: -1,
      spawned: false,
      calledTick: this.tick,
      arrivedTick: -1,
      strandedSince: -1,
      crewAfter,
      towing: false,
      blocked: [],
    };
    this.jobs.push(job);
    this.call(job);
  }

  /**
   * Call job `job`'s responder (C8 `call`): reserve the frame id it will have
   * on the road, so the call, its arrival and the all-clear all name it,
   * even while it waits for a free truck or never has to set off.
   */
  private call(job: ResponderJob): void {
    job.agentId = this.nextAgentId++;
    job.spawned = false;
    job.calledTick = this.tick;
    this.emit(
      {
        kind: 'call',
        cause: job.cause,
        tick: this.tick,
        ...this.scenePlace(job),
        agentIds: [job.agentId],
        responder: job.responder,
      },
      job.incident,
    );
  }

  /** Trucks and crews out from yard `key` (a fresh record for a yard not seen before). */
  private outOf(key: string): YardOut {
    let out = this.yardsOut.get(key);
    if (!out) {
      out = { tow_truck: 0, road_crew: 0 };
      this.yardsOut.set(key, out);
    }
    return out;
  }

  /** Where `s` metres along lane `lane` is on the map, with its road, for an event. */
  private placeAt(lane: number, s: number): { x: number; y: number; roadId?: string } {
    this.locate(lane, s);
    const roadId = this.laneRoadId[lane];
    return {
      x: Math.round(this.px * 10) / 10,
      y: Math.round(this.py * 10) / 10,
      ...(roadId ? { roadId } : {}),
    };
  }

  /** Where job `job`'s scene is, for its events. */
  private scenePlace(job: ResponderJob): { x: number; y: number; roadId?: string } {
    return job.place;
  }

  /**
   * Send a responder to each waiting call, oldest first: from the yard with
   * one free that has the quickest way there, in whichever direction has
   * room to pull out (else it waits a tick). A call no yard at all can reach
   * is stranded; after the old self-clearing time its wreck leaves the road
   * on its own, so a map with no way there doesn't lock up for good.
   */
  private dispatch(): void {
    for (let n = 0; n < this.jobs.length; n++) {
      const job = this.jobs[n]!;
      if (job.state !== 'waiting') continue;
      if (job.sceneLane < 0) continue;
      // Every truck (or crew) out: the call waits, with no routes to find.
      const fleet = fleetOf(job.responder);
      if (!this.yards.some((yard) => this.outOf(yard.key)[job.responder] < fleet)) {
        if (this.yards.length === 0 && job.strandedSince < 0) job.strandedSince = this.tick;
        continue;
      }
      const dest = this.groups.group[job.sceneLane]!;
      const share = job.sceneS / this.laneLength[job.sceneLane]!;
      const driver = driverKey(this.seed, RESPONDER_KEY_BASE + n);
      const ways: {
        yard: Yard;
        k: number;
        path: Int32Array;
        cost: number;
      }[] = [];
      let reachable = false;
      for (const busy of [false, true]) {
        for (const yard of this.yards) {
          const free = this.outOf(yard.key)[job.responder] < fleetOf(job.responder);
          if (free === busy) continue;
          yard.entry.groups.forEach((g, k) => {
            const from = yard.entry.shares[k]!;
            const ahead = g === dest && share > from;
            const path = ahead
              ? Int32Array.of(g)
              : this.finder.find(this.groups, this.route, g, dest, driver, g === dest);
            if (!path) return;
            reachable = true;
            if (busy) return;
            const cost =
              (ahead ? 0 : this.finder.cost) - from * this.laneTime[yard.entry.lanes[k]!]!;
            ways.push({ yard, k, path, cost });
          });
        }
        // Busy yards matter only to tell "wait for a truck" from "no way there".
        if (reachable) break;
      }
      if (!reachable) {
        if (job.strandedSince < 0) job.strandedSince = this.tick;
        continue;
      }
      job.strandedSince = -1;
      ways.sort((a, b) => a.cost - b.cost || a.k - b.k);
      for (const way of ways) {
        if (this.sendResponder(n, way.yard, way.k, way.path)) break;
      }
    }
  }

  /** Put job `n`'s responder on the road at yard `yard`'s access group `k`, if there is room; whether it went. */
  private sendResponder(n: number, yard: Yard, k: number, path: Int32Array): boolean {
    const job = this.jobs[n]!;
    const lane = yard.entry.lanes[k]!;
    const at = yard.entry.shares[k]! * this.laneLength[lane]!;
    if (!this.roomAt(lane, at)) return false;
    const tow = job.responder === 'tow_truck';
    // The id its call reserved; a truck sent again (the first lost its way)
    // is a new vehicle, so it is called again, with an id of its own.
    if (job.spawned) this.call(job);
    job.spawned = true;
    const id = job.agentId;
    const target = path[1] ?? -1;
    const values: Partial<Record<AgentColumn, number>> = {
      agentId: id,
      agentKey: RESPONDER_KEY_BASE + n,
      agentLane: lane,
      agentNext: this.nextToward(lane, target),
      agentTarget: target,
      agentS: at,
      agentLength: tow ? TOW_TRUCK_LENGTH_M : ROAD_CREW_LENGTH_M,
      agentDest: path.at(-1)!,
      agentIncident: job.incident,
      agentJoinTick: this.tick,
      agentJoinFree: this.freeAhead(lane, at),
      agentKind: tow ? AgentKind.towTruck : AgentKind.roadCrew,
      agentJob: n,
      agentWork: Work.responding,
    };
    const columns = this.columns();
    for (const [name, , initial] of AGENT_COLUMNS) {
      columns[name] = append(columns[name], values[name] ?? initial);
    }
    this.agentPath.push(path);
    this.outOf(yard.key)[job.responder]++;
    this.responderYard.set(id, yard.key);
    job.state = 'responding';
    job.yard = yard.key;
    return true;
  }

  /**
   * Responder `i`'s route to its scene's road: straight along it if the
   * scene is still ahead, else round the block. With no way there any more,
   * it goes home and the call waits for another.
   */
  private routeToScene(i: number, forced: boolean): void {
    const job = this.jobs[this.agentJob[i]!]!;
    const lane = this.agentLane[i]!;
    const g = this.groups.group[lane]!;
    // Its scene is being found again after an edit (see replaceGraph): it roams meanwhile.
    if (job.sceneLane < 0) {
      this.agentTarget[i] = this.chooseTarget(lane, () => this.pick(i));
      return;
    }
    const dest = this.groups.group[job.sceneLane]!;
    const share = job.sceneS / this.laneLength[job.sceneLane]!;
    if (g === dest && this.agentS[i]! / this.laneLength[lane]! <= share + SCENE_PAST_SHARE) {
      this.agentPath[i] = Int32Array.of(g);
      this.agentStep[i] = 0;
      this.agentDest[i] = g;
      this.agentTarget[i] = -1;
      return;
    }
    const driver = driverKey(this.seed, this.agentKey[i]!);
    const best = this.finder.find(this.groups, this.route, g, dest, driver, g === dest);
    if (!best) {
      // The call waits for another truck (sent with a call of its own).
      job.state = 'waiting';
      this.sendHome(i);
      return;
    }
    const current = pathCost(
      this.groups,
      this.route,
      this.agentPath[i]!,
      this.agentStep[i]!,
      driver,
    );
    if (forced || worthSwitching(current, this.finder.cost)) {
      this.agentPath[i] = best;
      this.agentStep[i] = 0;
      this.agentDest[i] = best.at(-1)!;
    }
    this.agentTarget[i] = this.agentPath[i]![this.agentStep[i]! + 1] ?? -1;
  }

  /**
   * Responder `i` drives back to its yard (the nearest yard's way out if its
   * own is gone) and leaves the road there; with no yard at all, at once.
   */
  private sendHome(i: number): void {
    this.agentWork[i] = Work.returning;
    this.agentWorkUntil[i] = -1;
    const key = this.responderYard.get(this.agentId[i]!);
    const yard = this.yards.find((y) => y.key === key) ?? this.yards[0];
    if (!yard) {
      this.cancelled.push(i);
      return;
    }
    this.agentDestZone[i] = yard.home;
    this.agentDest[i] = -1;
    const lane = this.agentLane[i]!;
    // Between roads, it plans on reaching the next one (see enterRoad).
    if (this.groups.group[lane]! < 0) return;
    this.reroute(i, true);
    this.agentNext[i] = this.nextToward(lane, this.agentTarget[i]!);
    this.resetApproach(i);
  }

  /**
   * Whether responder `i` is at its scene: stopped on the scene's road
   * within ON_SCENE_RANGE_M of where it stops, or stopped in a queue that
   * reaches the incident or that point (the crew walks the rest). A wreck
   * inside a junction holds up the queue into it without being in it. A
   * scene at the very start of its road (a wreck just past a junction) is
   * reached from the approach: stopped in the junction movement into that
   * road, or on the lane that leads to one (Codex, !133).
   */
  private atScene(i: number, job: ResponderJob): boolean {
    if (job.sceneLane < 0 || this.agentV[i]! >= STOPPED_SPEED) return false;
    const lane = this.agentLane[i]!;
    const g = this.groups.group[lane]!;
    const sceneGroup = this.groups.group[job.sceneLane]!;
    if (g < 0 || g !== sceneGroup) {
      // On the approach its stopping point is the end of its own lane: at the
      // line, or in the junction, the wreck itself is what holds it there.
      return job.sceneS <= ON_SCENE_RANGE_M && this.onApproach(i, sceneGroup)
        ? this.queueReaches(i, job, lane, this.laneLength[lane]!)
        : false;
    }
    const stop = (job.sceneS / this.laneLength[job.sceneLane]!) * this.laneLength[lane]!;
    if (Math.abs(stop - this.agentS[i]!) <= ON_SCENE_RANGE_M) return true;
    return this.queueReaches(i, job, lane, stop);
  }

  /** Whether car `i` is in a junction movement into road group `g`, or on the lane before one it is taking. */
  private onApproach(i: number, g: number): boolean {
    const into = (c: number) =>
      c >= 0 &&
      this.laneIsConnector[c] === 1 &&
      this.laneSuccessors[c]!.some((l) => this.groups.group[l] === g);
    return into(this.agentLane[i]!) || into(this.agentNext[i]!);
  }

  /**
   * Whether the queue ahead of stopped responder `i` (on `lane`) reaches its
   * incident, or its front car is at `stop` on this lane or past the lane.
   */
  private queueReaches(i: number, job: ResponderJob, lane: number, stop: number): boolean {
    let ahead = this.carAhead(i);
    let front = i;
    for (let hops = 0; ahead >= 0 && hops < SCENE_QUEUE_CARS; hops++) {
      if (this.agentIncident[ahead] === job.incident && this.standing(ahead)) return true;
      if (this.agentV[ahead]! >= QUEUE_SPEED) return false;
      front = ahead;
      ahead = this.carAhead(ahead);
    }
    // The queue's front car is at the stopping point, or past this lane.
    return (
      ahead < 0 &&
      (this.agentLane[front] !== lane || this.agentS[front]! >= stop - ON_SCENE_RANGE_M)
    );
  }

  /**
   * Responder `i`'s braking for where it stops at its scene (any lane of the
   * scene's road, at the same share along); none once well past it.
   */
  private sceneStop(i: number, lane: number, desired: number, idm: IdmParams): number {
    const job = this.jobs[this.agentJob[i]!]!;
    if (job.sceneLane < 0 || this.groups.group[lane] !== this.groups.group[job.sceneLane]) {
      return Number.POSITIVE_INFINITY;
    }
    const stop = (job.sceneS / this.laneLength[job.sceneLane]!) * this.laneLength[lane]!;
    const gap = stop - this.agentS[i]!;
    if (gap < -ON_SCENE_RANGE_M) return Number.POSITIVE_INFINITY;
    const v = this.agentV[i]!;
    return idmAcceleration(v, desired, Math.max(gap, SCENE_STOP_MIN_GAP_M), v, idm);
  }

  /**
   * Responders arrive and finish their work (A19). On arrival: lights on, an
   * on-scene event naming the lanes now blocked. A tow truck's work done, the
   * wrecks leave with it; then a road crew is called if the crash left
   * debris, else the incident is cleared. A crew's work done, it is cleared.
   */
  private updateResponders(): void {
    for (let i = 0; i < this.agentCount; i++) {
      const n = this.agentJob[i]!;
      if (n < 0) continue;
      const job = this.jobs[n]!;
      const work = this.agentWork[i];
      if (work === Work.responding && job.agentId === this.agentId[i] && this.atScene(i, job)) {
        const tow = job.responder === 'tow_truck';
        this.agentWork[i] = Work.onScene;
        this.agentWorkUntil[i] = this.tick + (tow ? this.towWorkTicks : this.crewWorkTicks);
        job.state = 'onScene';
        job.arrivedTick = this.tick;
        const blocked = new Set<string>();
        if (tow)
          for (const w of this.wrecksOf(job.incident))
            blocked.add(this.laneIds[this.agentLane[w]!]!);
        blocked.add(this.laneIds[this.agentLane[i]!]!);
        job.blocked = [...blocked].slice(0, MAX_EVENT_LANES);
        this.emit(
          {
            kind: 'on_scene',
            cause: job.cause,
            tick: this.tick,
            ...this.scenePlace(job),
            agentIds: [this.agentId[i]!],
            responder: job.responder,
            responseS: Math.round(((this.tick - job.calledTick) / SIM_TICK_HZ) * 10) / 10,
            laneIds: job.blocked,
          },
          job.incident,
        );
      } else if (work === Work.onScene && this.tick >= this.agentWorkUntil[i]!) {
        this.finishWork(i, job);
      }
    }
  }

  /** Responder `i` has finished at its scene (see updateResponders). */
  private finishWork(i: number, job: ResponderJob): void {
    if (job.responder === 'tow_truck') {
      const crewScene = job.crewAfter ? this.sceneOf(job.incident, false) : null;
      const wrecks = this.wrecksOf(job.incident);
      for (const w of wrecks) this.cancelled.push(w);
      job.towing = wrecks.length > 0;
      if (crewScene) this.addJob(job.incident, 'road_crew', job.cause, crewScene, false);
      else this.clear(job);
    } else {
      this.clear(job);
    }
    job.state = 'returning';
    this.sendHome(i);
  }

  /**
   * Incident `job.incident` is over: its lanes are open again (C8
   * `cleared`), named by the job's responder (the id its call reserved, on
   * the road or not). Every way a crash or breakdown ends comes here, once:
   * the app keeps an incident going on until it hears this.
   */
  private clear(job: ResponderJob): void {
    if (this.clearedIncidents.has(job.incident)) return;
    this.clearedIncidents.add(job.incident);
    this.emit(
      {
        kind: 'cleared',
        cause: job.cause,
        tick: this.tick,
        ...this.scenePlace(job),
        agentIds: [job.agentId],
        responder: job.responder,
        ...(job.blocked.length > 0 ? { laneIds: job.blocked } : {}),
      },
      job.incident,
    );
  }

  /**
   * Calls no yard can reach: a tow call's wrecks leave the road on their own
   * after the old self-clearing time (decision 30), as if towed at once; a
   * crew call is stood down. Either way the incident is cleared.
   */
  private strandedCalls(): void {
    for (const job of this.jobs) {
      if (job.state !== 'waiting' || job.strandedSince < 0) continue;
      if (job.responder === 'road_crew') {
        job.state = 'done';
        this.clear(job);
        continue;
      }
      const wrecks = this.wrecksOf(job.incident);
      const crashed = wrecks.some((w) => this.agentCrashedAt[w]! >= 0);
      const limit = crashed ? this.crashClearTicks : this.breakdownClearTicks;
      if (this.tick - job.strandedSince < limit) continue;
      job.state = 'done';
      const lanes = [...new Set(wrecks.map((w) => this.laneIds[this.agentLane[w]!]!))];
      job.blocked = lanes.slice(0, MAX_EVENT_LANES);
      this.clear(job);
      for (const w of wrecks) this.cancelled.push(w);
    }
  }

  /**
   * Responder `id` (of job `n`) left the road: its yard has it back. A call
   * it hadn't finished (an edit took its road) waits for another.
   */
  private releaseResponder(id: number, n: number): void {
    const job = this.jobs[n]!;
    const key = this.responderYard.get(id);
    if (key !== undefined) {
      const out = this.outOf(key);
      out[job.responder] = Math.max(0, out[job.responder] - 1);
      this.responderYard.delete(id);
    }
    if (job.agentId !== id) return;
    if (job.state === 'returning') job.state = 'done';
    // Another truck will be sent, with a call of its own (see sendResponder).
    else if (job.state === 'responding' || job.state === 'onScene') job.state = 'waiting';
  }

  /** Whether a tow truck is on its way to or working at incident `incident`. */
  private helpComing(incident: number): boolean {
    return this.jobs.some(
      (job) => job.incident === incident && (job.state === 'responding' || job.state === 'onScene'),
    );
  }

  /** Where zone `zone`'s cars join and leave the road, or null when it has no road. */
  accessOf(zone: number): ZoneAccess | null {
    return this.access[zone] ?? null;
  }

  /** The trip cars that left the road since the last call: arrived, or their trips cancelled. */
  takeTripOutcomes(): TripOutcome[] {
    const out = this.outcomes;
    this.outcomes = [];
    return out;
  }

  /**
   * The quickest route as `driver` sees it from group `g`, `share` of the way
   * along, to either access group of zone `zone`: along the same road when the
   * access point is still ahead, else round the block or to the other side.
   */
  private tripRoute(g: number, share: number, zone: number, driver: number): Int32Array | null {
    const to = this.access[zone];
    let best: Int32Array | null = null;
    this.tripCost = Number.POSITIVE_INFINITY;
    for (let k = 0; to && k < to.groups.length; k++) {
      const dest = to.groups[k]!;
      const ahead = dest === g && to.shares[k]! > share;
      const path = ahead
        ? Int32Array.of(g)
        : this.finder.find(this.groups, this.route, g, dest, driver, dest === g);
      const cost = ahead ? 0 : this.finder.cost;
      if (path && cost < this.tripCost) {
        best = path;
        this.tripCost = cost;
      }
    }
    return best;
  }

  /**
   * Whether a car can pull out from rest at `at` metres along road lane
   * `lane`: its length clear of the car ahead, and every car behind it, on the
   * lane or coming through the junction before it, far enough back that IDM
   * slows it for the new car no harder than comfortably (decided 2026-10-29).
   * IDM's own response, as it keeps a time headway and reacts to the closing
   * speed, not just a stopping distance.
   */
  private roomAt(lane: number, at: number): boolean {
    const gap = this.idm.minGap;
    const feeders = this.laneFeeders[lane]!;
    for (let j = 0; j < this.agentCount; j++) {
      const on = this.agentLane[j]!;
      const next = this.agentNext[j]!;
      let behind: number;
      if (on === lane || this.agentGlideFrom[j] === lane) {
        // A car gliding out of the lane is placed by its new one, which may start further on.
        const s = this.agentS[j]! + (on === lane ? 0 : this.agentGlideDelta[j]!);
        if (s >= at) {
          if (s - this.agentLength[j]! - at < gap) return false;
          continue;
        }
        behind = at - CAR_LENGTH_M - s;
      } else if (feeders.includes(on)) {
        behind = this.laneLength[on]! - this.agentS[j]! + at - CAR_LENGTH_M;
      } else if (next >= 0 && feeders.includes(next)) {
        behind =
          this.laneLength[on]! - this.agentS[j]! + this.laneLength[next]! + at - CAR_LENGTH_M;
      } else {
        continue;
      }
      // The new car starts at rest, so the closing speed is the follower's own.
      const v = this.agentV[j]!;
      const desired = this.laneSpeed[on]! * this.agentDesired[j]!;
      if (idmAcceleration(v, desired, behind, v, this.idm) < -this.idm.comfortDecel) return false;
    }
    return true;
  }

  /**
   * Take off the road the trip cars marked in `arrived` (at their destination)
   * and those in `cancelled`, keeping the rest in order, and note each trip's
   * outcome for `takeTripOutcomes`.
   */
  private removeTripCars(arrived: Uint8Array | null): void {
    if (!arrived && this.cancelled.length === 0) return;
    const leaving = arrived ?? new Uint8Array(this.agentCount);
    for (const i of this.cancelled) leaving[i] = 2;
    this.cancelled.length = 0;
    const keep: number[] = [];
    for (let i = 0; i < this.agentCount; i++) {
      if (!leaving[i]) {
        keep.push(i);
        continue;
      }
      // A responder that leaves (home again, or with no way on) is back at its yard (A19).
      if (this.agentJob[i]! >= 0) this.releaseResponder(this.agentId[i]!, this.agentJob[i]!);
      else if (leaving[i] === 1) this.routing.arrivals++;
      // A fixed-fleet car (no trip) that leaves, such as a broken-down one, has no outcome.
      if (this.agentTrip[i]! >= 0) {
        this.outcomes.push({
          trip: this.agentTrip[i]!,
          tick: this.tick,
          arrived: leaving[i] === 1,
          towed: this.agentCrashedAt[i]! >= 0 || this.agentBrokenAt[i]! >= 0,
        });
      }
    }
    const columns = this.columns();
    for (const [name] of AGENT_COLUMNS) {
      const old = columns[name];
      const out = new (old.constructor as new (length: number) => Column)(keep.length);
      keep.forEach((i, k) => (out[k] = old[i]!));
      columns[name] = out;
    }
    this.agentPath = keep.map((i) => this.agentPath[i]!);
  }

  /** The per-agent columns by name, for code that treats them all alike. */
  private columns(): Record<AgentColumn, Column> {
    return this as unknown as Record<AgentColumn, Column>;
  }

  /** Fresh columns for `count` cars, each at its starting value. */
  private allocateAgents(count: number): void {
    const columns = this.columns();
    for (const [name, Type, initial] of AGENT_COLUMNS) {
      columns[name] = new Type(count).fill(initial);
    }
  }

  /** Whether agent `i` may enter the junction ahead this tick (A8; true when not at one). */
  junctionGate(i: number): boolean {
    return this.agentGate[i] === 1;
  }

  /** Agent `i`'s lane change (A9): the lane it is signalling toward and the one it is gliding out of, -1 for none. */
  laneChange(i: number): { toward: number; from: number } {
    return { toward: this.agentChangeTo[i]!, from: this.agentGlideFrom[i]! };
  }

  /**
   * Swap in a new lane graph between ticks, after an edit. A car whose lane
   * survives (same id) keeps it, at the same share of its length, and keeps
   * its route if every road and turn on it survives; otherwise it re-plans,
   * and picks a new destination if its own went. Lane changes under way are
   * dropped. Lanes that survive keep their measured speeds. Cars on lanes that
   * no longer exist are removed; returns how many.
   */
  replaceGraph(graph: LaneGraph): number {
    const oldIds = this.laneIds;
    const oldLength = this.laneLength;
    const oldFree = this.laneFree;
    const oldFlow = this.laneFlow;
    const oldWindow = { sum: this.windowSum, ticks: this.windowTicks, bytes: this.laneCongestion };
    const oldGroups = this.groups.ids;
    const oldTarget = this.agentTarget;
    const oldDest = this.agentDest;
    const oldStep = this.agentStep;
    const oldLoops = this.agentLoops;
    const oldPath = this.agentPath;
    const old = {
      id: this.agentId,
      key: this.agentKey,
      chances: this.agentChances,
      picks: this.agentPicks,
      lane: this.agentLane,
      next: this.agentNext,
      s: this.agentS,
      v: this.agentV,
      acc: this.agentAcc,
      desired: this.agentDesired,
      length: this.agentLength,
      arrivedAt: this.agentArrivedAt,
      stoppedAt: this.agentStoppedAt,
      committed: this.agentCommitted,
      gate: this.agentGate,
      trip: this.agentTrip,
      destZone: this.agentDestZone,
      chaos: this.agentChaos,
      lookAt: this.agentLookAt,
      lookUntil: this.agentLookUntil,
      breakAt: this.agentBreakAt,
      brokenAt: this.agentBrokenAt,
      running: this.agentRunning,
      ranRedAt: this.agentRanRedAt,
      ranStop: this.agentRanStop,
      crashedAt: this.agentCrashedAt,
      nearMissAt: this.agentNearMissAt,
      speedingAt: this.agentSpeedingAt,
      stillSince: this.agentStillSince,
      incident: this.agentIncident,
      spotted: this.agentSpotted,
      redsRun: this.agentRedsRun,
      stopsRolled: this.agentStopsRolled,
      nearMisses: this.agentNearMisses,
      pace: this.agentPace,
      joinTick: this.agentJoinTick,
      joinFree: this.agentJoinFree,
      kind: this.agentKind,
      job: this.agentJob,
      work: this.agentWork,
      workUntil: this.agentWorkUntil,
    };
    this.loadGraph(graph);
    const index = new Map(this.laneIds.map((id, i) => [id, i]));
    // Responders' scenes on the new lanes (A19), before anyone re-plans a route there.
    for (const job of this.jobs) job.sceneLane = index.get(job.sceneLaneId) ?? -1;
    oldIds.forEach((id, l) => {
      const at = index.get(id);
      if (at === undefined) return;
      this.laneFlow[at] = oldFlow[l]!;
      // Congestion colours carry on through an edit, slot for slot.
      const from = l * CONGESTION_SLOTS;
      const to = at * CONGESTION_SLOTS;
      this.windowSum.set(oldWindow.sum.subarray(from, from + CONGESTION_SLOTS), to);
      this.windowTicks.set(oldWindow.ticks.subarray(from, from + CONGESTION_SLOTS), to);
      this.laneCongestion[at] = oldWindow.bytes[l]!;
    });
    this.updateTimes();
    const groupAt = new Map(this.groups.ids.map((id, g) => [id, g]));
    const regroup = (g: number): number => (g < 0 ? -1 : (groupAt.get(oldGroups[g]!) ?? -1));
    const kept: number[] = [];
    for (let i = 0; i < old.lane.length; i++) {
      if (index.has(oldIds[old.lane[i]!]!)) {
        kept.push(i);
      } else if (old.job[i]! >= 0) {
        this.releaseResponder(old.id[i]!, old.job[i]!);
      } else if (old.trip[i]! >= 0) {
        this.outcomes.push({
          trip: old.trip[i]!,
          tick: this.tick,
          arrived: false,
          towed: old.crashedAt[i]! >= 0 || old.brokenAt[i]! >= 0,
        });
      }
    }
    const count = kept.length;
    this.allocateAgents(count);
    this.agentPath = Array.from({ length: count }, () => NO_ROUTE);
    kept.forEach((i, k) => {
      const before = old.lane[i]!;
      const lane = index.get(oldIds[before]!)!;
      const from = oldLength[before]!;
      const to = this.laneLength[lane]!;
      this.agentId[k] = old.id[i]!;
      this.agentKey[k] = old.key[i]!;
      this.agentChances[k] = old.chances[i]!;
      this.agentPicks[k] = old.picks[i]!;
      this.agentLane[k] = lane;
      // An unchanged lane keeps the exact position; rescaling would round it.
      this.agentS[k] =
        from === to ? old.s[i]! : Math.min(to, from > 0 ? (old.s[i]! / from) * to : 0);
      this.agentV[k] = old.v[i]!;
      this.agentAcc[k] = old.acc[i]!;
      this.agentDesired[k] = old.desired[i]!;
      this.agentLength[k] = old.length[i]!;
      this.agentLoops[k] = oldLoops[i]!;
      this.agentDest[k] = regroup(oldDest[i]!);
      const zone = old.destZone[i]!;
      this.agentTrip[k] = old.trip[i]!;
      this.agentDestZone[k] = zone;
      // A chaos driver stays one; a runner decides afresh at its next light or stop sign.
      this.agentChaos[k] = old.chaos[i]!;
      this.agentLookAt[k] = old.lookAt[i]!;
      this.agentLookUntil[k] = old.lookUntil[i]!;
      this.agentBreakAt[k] = old.breakAt[i]!;
      this.agentBrokenAt[k] = old.brokenAt[i]!;
      this.agentRunning[k] = old.running[i]!;
      this.agentRanRedAt[k] = old.ranRedAt[i]!;
      this.agentRanStop[k] = old.ranStop[i]!;
      this.agentCrashedAt[k] = old.crashedAt[i]!;
      this.agentNearMissAt[k] = old.nearMissAt[i]!;
      this.agentSpeedingAt[k] = old.speedingAt[i]!;
      // What is known about the driver stays; its wait starts again on the new layout.
      this.agentStillSince[k] = old.stillSince[i]!;
      this.agentIncident[k] = old.incident[i]!;
      this.agentSpotted[k] = old.spotted[i]!;
      this.agentRedsRun[k] = old.redsRun[i]!;
      this.agentStopsRolled[k] = old.stopsRolled[i]!;
      this.agentNearMisses[k] = old.nearMisses[i]!;
      // A stuck car stays stuck through an edit until it gets moving again.
      this.agentPace[k] = old.pace[i]!;
      // A responder keeps its job and what it was doing (A19).
      this.agentKind[k] = old.kind[i]!;
      this.agentJob[k] = old.job[i]!;
      this.agentWork[k] = old.work[i]!;
      this.agentWorkUntil[k] = old.workUntil[i]!;
      // Its time on this road still counts toward the junction ahead. Its
      // baseline keeps what it drove before the edit and takes the rest of
      // the lane as the edit left it (a new limit, length or shape).
      this.agentJoinTick[k] = old.joinTick[i]!;
      const leftBefore = from > 0 ? (Math.max(0, from - old.s[i]!) / from) * oldFree[before]! : 0;
      this.agentJoinFree[k] = Math.max(
        0,
        old.joinFree[i]! - leftBefore + this.freeAhead(lane, this.agentS[k]!),
      );
      // Its route, if the edit left every road and turn on it (and, for a trip,
      // its destination's access point on the same road), else a new one.
      const path = Int32Array.from(oldPath[i]!, regroup);
      const step = oldStep[i]!;
      const g = this.groups.group[lane]!;
      let intact =
        this.agentDest[k]! >= 0 &&
        path.at(-1) === this.agentDest[k] &&
        (zone < 0 || this.access[zone]?.groups.includes(this.agentDest[k]!) === true);
      for (let m = step + 2; intact && m < path.length; m++) {
        intact = path[m - 1]! >= 0 && this.groups.exits[path[m - 1]!]!.includes(path[m]!);
      }
      intact &&= (g < 0 || path[step] === g) && this.leadsTo(lane, path[step + 1] ?? -1);
      if (intact) {
        this.agentPath[k] = path;
        this.agentStep[k] = step;
      }
      let target = intact ? path[step + 1]! : regroup(oldTarget[i]!);
      const keepsTurn = target >= 0 && this.leadsTo(lane, target);
      if (!keepsTurn) target = this.chooseTarget(lane, () => this.pick(k));
      this.agentTarget[k] = target;
      // A cut route is re-planned now if the car may still change its turn ahead
      // (or must); otherwise, like a car between roads, on reaching the next road.
      const mayTurn = keepsTurn && !old.committed[i] && this.farFromLine(k);
      const routed = this.agentDest[k]! >= 0 || this.agentLoops[k] || zone >= 0;
      if (!intact && g >= 0 && routed && (!keepsTurn || mayTurn)) this.reroute(k, true);
      const next = this.nextToward(lane, this.agentTarget[k]!);
      this.agentNext[k] = next;
      const keepsNext =
        next >= 0 && old.next[i]! >= 0 && this.laneIds[next] === oldIds[old.next[i]!];
      if (keepsNext) {
        // Still heading for the same junction movement: its approach carries on.
        this.agentArrivedAt[k] = old.arrivedAt[i]!;
        this.agentStoppedAt[k] = old.stoppedAt[i]!;
        this.agentCommitted[k] = old.committed[i]!;
        this.agentGate[k] = old.gate[i]!;
      }
    });
    this.reviewJobs();
    // Trips the edit left without a way to their destination end here.
    this.removeTripCars(null);
    return old.lane.length - this.agentCount;
  }

  /**
   * After an edit (A19): a call whose scene's lane went is found again from
   * its wrecks; a tow call whose wrecks the edit took is over, and so is a
   * crew call whose lane went. Responders on their way re-plan.
   */
  private reviewJobs(): void {
    this.jobs.forEach((job) => {
      if (job.state === 'done' || job.state === 'returning') return;
      const i = job.agentId >= 0 ? this.agentId.indexOf(job.agentId) : -1;
      if (job.responder === 'tow_truck' && job.sceneLane < 0) {
        const scene = this.sceneOf(job.incident, true);
        if (scene) {
          job.sceneLaneId = this.laneIds[scene.lane]!;
          job.sceneLane = scene.lane;
          job.sceneS = scene.s;
          job.place = this.placeAt(scene.lane, scene.s);
        }
      }
      const over =
        job.sceneLane < 0 ||
        (job.responder === 'tow_truck' && this.wrecksOf(job.incident).length === 0);
      if (over) {
        // The call is over whether its truck is out or still waiting for one.
        this.clear(job);
        if (i >= 0 && this.agentJob[i] !== -1) {
          job.state = 'returning';
          this.sendHome(i);
        } else {
          job.state = 'done';
        }
        return;
      }
      if (
        i >= 0 &&
        this.agentWork[i] === Work.responding &&
        this.groups.group[this.agentLane[i]!]! >= 0
      ) {
        this.reroute(i, true);
        this.agentNext[i] = this.nextToward(this.agentLane[i]!, this.agentTarget[i]!);
      }
    });
  }

  /** Build the lane and signal tables for a graph. */
  private loadGraph(graph: LaneGraph): void {
    // Check first, so a graph the sim can't run leaves the current one in place.
    for (const node of graph.nodes) {
      if (node.signalPlan && node.signalPlan.phases.length > MAX_SIGNAL_PHASES) {
        throw new RangeError(`Signal "${node.id}" has more than ${MAX_SIGNAL_PHASES} phases`);
      }
    }
    const laneIndex = new Map<string, number>();
    graph.lanes.forEach((lane, i) => laneIndex.set(lane.id, i));
    const n = graph.lanes.length;
    this.laneIds = graph.lanes.map((lane) => lane.id);
    this.laneRoadId = graph.lanes.map((lane) => lane.roadId);
    this.laneNodeId = graph.lanes.map((lane) => lane.nodeId);
    this.laneLength = new Float64Array(n);
    this.laneSpeed = new Float64Array(n);
    this.laneIsConnector = new Uint8Array(n);
    this.laneSuccessors = [];
    this.laneX = [];
    this.laneY = [];
    this.laneCumulative = [];
    const feeders: number[][] = Array.from({ length: n }, () => []);

    graph.lanes.forEach((lane, i) => {
      const count = lane.points.length;
      const xs = new Float64Array(count);
      const ys = new Float64Array(count);
      const cumulative = new Float64Array(count);
      lane.points.forEach(([x, y], k) => {
        xs[k] = x;
        ys[k] = y;
        if (k > 0) {
          const dx = x - xs[k - 1]!;
          const dy = y - ys[k - 1]!;
          cumulative[k] = cumulative[k - 1]! + Math.sqrt(dx * dx + dy * dy);
        }
      });
      this.laneX.push(xs);
      this.laneY.push(ys);
      this.laneCumulative.push(cumulative);
      this.laneLength[i] = cumulative[count - 1]!;
      this.laneSpeed[i] = lane.speedLimitKmh * KMH_TO_MS;
      this.laneIsConnector[i] = lane.kind === 'connector' ? 1 : 0;
      const successors = Int32Array.from(lane.successorIds, (id) => laneIndex.get(id)!);
      this.laneSuccessors.push(successors);
      if (lane.kind === 'connector') {
        for (const successor of successors) feeders[successor]!.push(i);
      }
    });
    this.laneFeeders = feeders.map((list) => Int32Array.from(list));

    this.laneSignal = new Uint8Array(n);
    this.laneSignalSince = new Int32Array(n);
    this.connectorSignal = new Int32Array(n).fill(-1);
    this.connectorPhases = new Uint32Array(n);
    this.signals = [];
    const signalAt = new Map<string, number>();
    for (const node of graph.nodes) {
      if (!node.signalPlan) continue;
      const signal = this.signals.length;
      signalAt.set(node.id, signal);
      const timing: SignalTiming = {
        offsetDs: Math.round(node.signalPlan.offsetS * SIM_TICK_HZ),
        cycleDs: 0,
        greenDs: [],
        amberDs: [],
        allRedDs: [],
      };
      node.signalPlan.phases.forEach((phase, p) => {
        timing.greenDs.push(Math.round(phase.greenS * SIM_TICK_HZ));
        timing.amberDs.push(Math.round(phase.amberS * SIM_TICK_HZ));
        timing.allRedDs.push(Math.round(phase.allRedS * SIM_TICK_HZ));
        for (const id of phase.greenLaneIds) this.connectorPhases[laneIndex.get(id)!]! |= 1 << p;
      });
      timing.cycleDs = timing.greenDs.reduce(
        (sum, green, p) => sum + green + timing.amberDs[p]! + timing.allRedDs[p]!,
        0,
      );
      this.signals.push(timing);
    }
    // Every connector at a signal is controlled: red unless one of its phases is green.
    const signalled: number[] = [];
    graph.lanes.forEach((lane, i) => {
      const signal = lane.kind === 'connector' ? signalAt.get(lane.nodeId ?? '') : undefined;
      if (signal === undefined) return;
      this.connectorSignal[i] = signal;
      signalled.push(i);
    });
    this.signalledConnectors = Int32Array.from(signalled);
    this.signalActivePhase = new Int32Array(this.signals.length);
    this.signalStage = new Uint8Array(this.signals.length);
    this.signalAmberStart = new Int32Array(this.signals.length);
    this.updateSignals();
    this.buckets = Array.from({ length: n }, () => []);
    const paths = this.laneX.map((xs, i) => ({
      xs,
      ys: this.laneY[i]!,
      cumulative: this.laneCumulative[i]!,
    }));
    this.junctions = buildJunctionTables(graph, laneIndex, paths);
    this.waiting = graph.nodes.map(() => []);
    // Diagnostics (A27): each node's approach lanes, and fresh windows.
    this.nodeIds = graph.nodes.map((node) => node.id);
    this.nodeControls = graph.nodes.map((node) => node.control);
    this.nodeApproaches = graph.nodes.map(() => []);
    this.nodeServed = new Uint8Array(graph.nodes.length);
    this.nodeGreen = new Uint8Array(graph.nodes.length);
    this.nodeCause = graph.nodes.map(() => null);
    const roadsAt = graph.nodes.map(() => new Set<string>());
    for (let i = 0; i < n; i++) {
      if (this.laneIsConnector[i]) continue;
      const first = this.laneSuccessors[i]![0];
      if (first !== undefined && this.laneIsConnector[first]) {
        const node = this.junctions.node[first]!;
        this.nodeApproaches[node]!.push(i);
        if (this.laneRoadId[i] !== undefined) roadsAt[node]!.add(this.laneRoadId[i]!);
      }
      // A road that only leaves a node still meets it.
      for (const from of this.junctions.predecessors[i]!) {
        const node = this.junctions.node[from]!;
        if (node >= 0 && this.laneRoadId[i] !== undefined) roadsAt[node]!.add(this.laneRoadId[i]!);
      }
    }
    this.nodeIsJunction = Uint8Array.from(roadsAt, (roads) => (roads.size >= 3 ? 1 : 0));
    this.diagStarved = new Int32Array(n * CONGESTION_SLOTS);
    this.diagSpill = new Int32Array(n * CONGESTION_SLOTS);
    this.diagWastedRed = new Int32Array(n * CONGESTION_SLOTS);
    this.diagWaitSum = new Int32Array(n * CONGESTION_SLOTS);
    this.diagRedSum = new Int32Array(n * CONGESTION_SLOTS);
    this.diagWaitCount = new Int32Array(n * CONGESTION_SLOTS);
    this.diagSpillFrom = new Int32Array(n).fill(-1);
    this.laneQueued = new Int32Array(n);
    this.laneQueueRedS = new Float64Array(n).fill(-1);
    this.diagOverflow = new Int32Array(n * CONGESTION_SLOTS);
    this.diagSlot = 0;
    this.pins = [];
    this.lanePaths = paths;
    this.laneWidth = Float64Array.from(graph.lanes, (lane) => lane.widthM);
    this.roadOf = graph.lanes.map((lane) => lane.roadId);
    this.groups = buildLaneGroups(graph, laneIndex);
    const groups = this.groups;
    this.laneBeside = Uint8Array.from(graph.lanes, (_, i) =>
      groups.group[i]! >= 0 && groups.lanes[groups.group[i]!]!.length > 1 ? 1 : 0,
    );
    this.ghosts = Array.from({ length: n }, () => []);
    this.route = buildRouteGraph(groups);
    this.destinations = Int32Array.from(
      groups.exits.flatMap((exits, g) => (exits.length > 0 ? [g] : [])),
    );
    // Empty roads at the speed limit until cars drive them.
    this.laneFlow = this.laneSpeed.slice();
    this.laneTime = new Float64Array(n);
    this.flowSum = new Float64Array(n);
    this.flowTicks = new Int32Array(n);
    this.windowSum = new Float64Array(n * CONGESTION_SLOTS);
    this.windowTicks = new Int32Array(n * CONGESTION_SLOTS);
    this.laneCongestion = new Uint8Array(n).fill(LaneCongestion.noTraffic);
    this.updateTimes();
    // A lane's time for a car alone on the roads: its length at its limit,
    // plus what a junction costs even with nobody else there (C15).
    this.laneFree = Float64Array.from(
      this.laneLength,
      (length, lane) =>
        length / this.laneSpeed[lane]! + (this.laneIsConnector[lane] ? this.aloneLoss(lane) : 0),
    );
    refreshCosts(this.route, this.laneFree, this.route.free);
    this.access = graph.zones.map((zone) => this.zoneAccess(zone, graph));
    this.loadYards(graph);
  }

  /**
   * The tow yards (A19, decision 32a): every `depot` zone with a road. On a
   * map with none, the map edge stands in for one: responders drive in on
   * the roads that leave the outermost junctions (dead ends, if the map has
   * any; else the junctions nearest its bounds) and leave by the quickest of
   * the roads that reach them. Its way out is an extra `access` entry, after
   * the zones'.
   */
  private loadYards(graph: LaneGraph): void {
    this.yards = [];
    graph.zones.forEach((zone, z) => {
      const entry = this.access[z];
      if (zone.landUse === 'depot' && entry) {
        this.yards.push({ key: `zone:${zone.id}`, entry, home: z });
      }
    });
    if (this.yards.length > 0) return;
    const degree = new Map<string, number>();
    for (const road of graph.roads) {
      degree.set(road.fromNodeId, (degree.get(road.fromNodeId) ?? 0) + 1);
      degree.set(road.toNodeId, (degree.get(road.toNodeId) ?? 0) + 1);
    }
    const { minX, minY, maxX, maxY } = graph.bounds;
    const inset = (x: number, y: number) => Math.min(x - minX, maxX - x, y - minY, maxY - y);
    const used = graph.nodes.filter((node) => degree.has(node.id));
    const ends = used.filter((node) => degree.get(node.id) === 1);
    const pool = ends.length > 0 ? ends : used;
    const nearest = Math.min(...pool.map((node) => inset(...node.position)));
    const outer = new Set(
      pool
        .filter((node) => inset(...node.position) <= nearest + EDGE_NODE_SLACK_M)
        .map((node) => node.id),
    );
    const entry: ZoneAccess = { groups: [], lanes: [], shares: [] };
    const exit: ZoneAccess = { groups: [], lanes: [], shares: [] };
    const add = (into: ZoneAccess, roadId: string, way: 'f' | 'b', leaving: boolean) => {
      const g = this.groups.ids.indexOf(`${roadId}/${way}`);
      if (g < 0) return;
      const lane = this.groups.lanes[g]!.findLast((l) => graph.lanes[l]!.kind === 'driving');
      if (lane === undefined) return;
      const length = this.laneLength[lane]!;
      const clear = Math.min(ACCESS_END_M, length / 2) / length;
      into.groups.push(g);
      into.lanes.push(lane);
      into.shares.push(leaving ? clear : 1 - clear);
    };
    for (const road of graph.roads) {
      if (outer.has(road.fromNodeId)) {
        add(entry, road.id, 'f', true);
        add(exit, road.id, 'b', false);
      }
      if (outer.has(road.toNodeId)) {
        add(entry, road.id, 'b', true);
        add(exit, road.id, 'f', false);
      }
    }
    if (entry.groups.length === 0 || exit.groups.length === 0) return;
    this.access.push(exit);
    this.yards.push({ key: EDGE_YARD, entry, home: this.access.length - 1 });
  }

  /**
   * Seconds a car alone on the roads loses at connector `c`, beyond driving
   * it at its limit: slowing for the turn and speeding up after it; a full
   * stop at a stop sign; at a signal, the average red a car arriving at a
   * random moment meets, and the stop that goes with it. An estimate, for
   * trips' empty-road times; the driving rules never read it.
   */
  private aloneLoss(c: number): number {
    const J = this.junctions;
    const perSpeed = (1 / this.idm.maxAccel + 1 / this.idm.comfortDecel) / 2;
    let v = 0;
    for (const lane of J.predecessors[c]!) v = Math.max(v, this.laneSpeed[lane]!);
    if (v <= 0) return 0;
    const through = Math.min(v, this.laneSpeed[c]!);
    // Slowing from v to the turn's speed and back, against cruising at v.
    const slowing = (((v - through) * (v - through)) / v) * perSpeed;
    // The same from v to a stop and back, and a moment stopped.
    const stopping = v * perSpeed + ALONE_STOP_S;
    switch (J.control[c]) {
      case Control.allWayStop:
        return stopping;
      case Control.stop:
        return J.priority[c] ? slowing : stopping;
      case Control.signal: {
        const timing = this.signals[this.connectorSignal[c]!]!;
        const phases = this.connectorPhases[c]!;
        const count = timing.greenDs.length;
        // The movement's cycle, as the lights show it (see `updateSignals`):
        // green in its phases, and through the change after one when it is
        // green in the next phase too.
        const cycle: { green: boolean; time: number }[] = [];
        for (let p = 0; p < count; p++) {
          const green = ((phases >>> p) & 1) === 1;
          cycle.push(
            { green, time: timing.greenDs[p]! },
            {
              green: green && ((phases >>> ((p + 1) % count)) & 1) === 1,
              time: timing.amberDs[p]! + timing.allRedDs[p]!,
            },
          );
        }
        const { share, wait } = redCost(cycle);
        // Right on red: alone, it stops and goes, with no red to wait out.
        const waitS = this.rightOnRed && J.right[c] === 1 ? 0 : wait / SIM_TICK_HZ;
        return waitS + share * stopping + (1 - share) * slowing;
      }
      default:
        return slowing;
    }
  }

  /**
   * Where a zone's cars join and leave the road (decided 2026-10-29): on the
   * road nearest the zone's centre, at the point nearest it, in the rightmost
   * through lane of each direction, kept ACCESS_END_M clear of either end.
   */
  private zoneAccess(zone: Zone, graph: LaneGraph): ZoneAccess | null {
    const [cx, cy] = zoneCentre(zone);
    let nearest = -1;
    let best = Number.POSITIVE_INFINITY;
    for (let lane = 0; lane < this.laneCount; lane++) {
      if (graph.lanes[lane]!.kind !== 'driving') continue;
      const d2 = project(this.lanePaths[lane]!, cx, cy, this.projection).d2;
      if (d2 < best) {
        best = d2;
        nearest = lane;
      }
    }
    if (nearest < 0) return null;
    const out: ZoneAccess = { groups: [], lanes: [], shares: [] };
    for (const way of ['f', 'b']) {
      const g = this.groups.ids.indexOf(`${this.roadOf[nearest]}/${way}`);
      if (g < 0) continue;
      const lane = this.groups.lanes[g]!.findLast((l) => graph.lanes[l]!.kind === 'driving')!;
      const length = this.laneLength[lane]!;
      const clear = Math.min(ACCESS_END_M, length / 2);
      const s = project(this.lanePaths[lane]!, cx, cy, this.projection).s;
      // The lane that starts at the edge leads onto the map.
      if (zone.outside && s < clear) out.inward = out.groups.length;
      out.groups.push(g);
      out.lanes.push(lane);
      out.shares.push(Math.min(Math.max(s, clear), length - clear) / length);
    }
    return out;
  }

  get currentTick(): number {
    return this.tick;
  }

  /** Seconds since the run started. */
  get simTimeS(): number {
    return this.tick / SIM_TICK_HZ;
  }

  get agents(): AgentState {
    return {
      id: this.agentId,
      key: this.agentKey,
      lane: this.agentLane,
      s: this.agentS,
      v: this.agentV,
      length: this.agentLength,
      desired: this.agentDesired,
      trip: this.agentTrip,
    };
  }

  laneLengthM(lane: number): number {
    return this.laneLength[this.checkLane(lane)]!;
  }

  /**
   * Seconds a car alone on the roads takes over a lane: its length at its
   * limit, and on a connector what the junction costs it with nobody else
   * there. What trips' empty-road times add up (C15).
   */
  laneEmptyRoadS(lane: number): number {
    return this.laneFree[this.checkLane(lane)]!;
  }

  isConnector(lane: number): boolean {
    return this.laneIsConnector[this.checkLane(lane)] === 1;
  }

  /** LaneSignal state of a lane at the current tick. */
  signalOf(lane: number): number {
    return this.laneSignal[this.checkLane(lane)]!;
  }

  /** Advance one fixed 0.1 s tick. */
  step(): void {
    this.tick++;
    this.updateSignals();
    this.updateChaos();
    this.fillBuckets();
    if (this.updateLaneChanges()) this.fillBuckets();
    this.updateApproaches();
    this.noteHolds();
    this.computeAccelerations();
    this.integrate();
    this.advanceLanes();
    this.detectCrashes();
    this.updateGlides();
    this.updateRoutes();
    this.finishTrips();
  }

  /** Trip cars at their destination's access point leave the road, as do those whose trips can't go on. */
  private finishTrips(): void {
    // Wrecks and broken-down cars leave with the tow truck that clears them
    // (A19); their trips are cancelled. Responders home again leave too.
    if (this.jobs.length > 0) {
      this.updateResponders();
      this.dispatch();
      this.strandedCalls();
    }
    let arrived: Uint8Array | null = null;
    for (let i = 0; i < this.agentCount; i++) {
      const to = this.agentDestZone[i]! >= 0 ? this.access[this.agentDestZone[i]!] : null;
      const lane = this.agentLane[i]!;
      const k = to ? to.groups.indexOf(this.groups.group[lane]!) : -1;
      if (k < 0 || this.agentS[i]! < to!.shares[k]! * this.laneLength[lane]!) continue;
      arrived ??= new Uint8Array(this.agentCount);
      arrived[i] = 1;
    }
    this.removeTripCars(arrived);
  }

  /** 32-bit FNV-1a hash of the full agent state, for golden replays. */
  stateHash(): string {
    let hash = 0x811c9dc5;
    const mix = (words: Uint32Array | Int32Array): void => {
      for (let k = 0; k < words.length; k++) {
        hash = Math.imul(hash ^ words[k]!, 0x01000193);
      }
    };
    mix(Int32Array.of(this.tick, this.agentCount));
    mix(this.agentLane);
    mix(this.agentNext);
    mix(new Uint32Array(this.agentS.buffer, this.agentS.byteOffset, this.agentS.length * 2));
    mix(new Uint32Array(this.agentV.buffer, this.agentV.byteOffset, this.agentV.length * 2));
    return (hash >>> 0).toString(16).padStart(8, '0');
  }

  /**
   * Write the current state for rendering: AGENT_FRAME_STRIDE floats per agent
   * into `agentsOut`, one LaneSignal byte per lane into `signalsOut`, and, when
   * given, one LaneCongestion byte per lane into `congestionOut` (A12).
   */
  writeFrame(agentsOut: Float32Array, signalsOut: Uint8Array, congestionOut?: Uint8Array): void {
    congestionOut?.set(this.laneCongestion);
    for (let i = 0; i < this.agentCount; i++) {
      const lane = this.agentLane[i]!;
      this.locate(lane, Math.max(0, this.agentS[i]! - this.agentLength[i]! / 2));
      let x = this.px;
      let y = this.py;
      let dx = this.pdx;
      let dy = this.pdy;
      const v = this.agentV[i]!;
      const glide = this.agentGlideLeft[i]!;
      if (glide > 0) {
        // Drawing only: slide over from the old lane, easing in and out, and
        // point along the path taken (forward motion plus the slide).
        const p = 1 - glide / GLIDE_TICKS;
        const rest = 1 - p * p * (3 - 2 * p);
        const sideways = (6 * p * (1 - p)) / (GLIDE_TICKS * DT);
        const forward = Math.max(v, 1) / Math.sqrt(dx * dx + dy * dy);
        x += this.agentGlideX[i]! * rest;
        y += this.agentGlideY[i]! * rest;
        dx = dx * forward - this.agentGlideX[i]! * sideways;
        dy = dy * forward - this.agentGlideY[i]! * sideways;
      }
      let flags = 0;
      if (this.agentAcc[i]! < BRAKING_FLAG_ACCEL) flags |= AgentFlag.braking;
      if (v < STOPPED_FLAG_SPEED) flags |= AgentFlag.stopped;
      const indicator = this.indicator(i, lane);
      if (indicator < 0) flags |= AgentFlag.indicatingLeft;
      if (indicator > 0) flags |= AgentFlag.indicatingRight;
      const chaos = this.agentChaos[i]!;
      if (chaos !== ChaosType.none) flags |= AgentFlag.chaos | (chaos << AGENT_CHAOS_SHIFT);
      if (this.agentBrokenAt[i]! >= 0) flags |= AgentFlag.brokenDown;
      if (this.agentCrashedAt[i]! >= 0) flags |= AgentFlag.crashed;
      if (this.agentSpotted[i] && chaos !== ChaosType.none) flags |= AgentFlag.spotted;
      // Tow trucks and road crews: lights on at work, and a tow truck taking a wreck away (A19).
      const work = this.agentWork[i];
      if (work === Work.onScene) flags |= AgentFlag.lights;
      if (work === Work.returning && this.jobs[this.agentJob[i]!]!.towing) {
        flags |= AgentFlag.towing;
      }

      const o = i * AGENT_FRAME_STRIDE;
      agentsOut[o] = this.agentId[i]!;
      agentsOut[o + 1] = x;
      agentsOut[o + 2] = y;
      agentsOut[o + 3] = Math.atan2(dy, dx);
      agentsOut[o + 4] = v;
      agentsOut[o + 5] = this.agentKind[i]!;
      agentsOut[o + 6] = flags;
      agentsOut[o + 7] = this.emoteOf(i, lane);
    }
    signalsOut.set(this.laneSignal);
  }

  /**
   * Agent `i`'s emote (decision 21): at most one, for a notable state. A16
   * sets the chaos ones; the rest come with the tasks that make their states.
   */
  private emoteOf(i: number, lane: number): number {
    // Help on the way (A19): a tow truck sent and not yet done.
    const wreck = this.agentCrashedAt[i]! >= 0 || this.agentBrokenAt[i]! >= 0;
    if (wreck && this.helpComing(this.agentIncident[i]!)) return Emote.helpComing;
    if (this.agentCrashedAt[i]! >= 0) return Emote.crashed;
    const nearMiss = this.agentNearMissAt[i]!;
    if (nearMiss >= 0 && this.tick - nearMiss < CHAOS_EMOTE_TICKS) return Emote.nearMiss;
    if (this.agentBrokenAt[i]! >= 0) return Emote.brokenDown;
    const chaos = this.agentChaos[i];
    if (chaos === ChaosType.none) return Emote.none;
    if (this.agentRanRedAt[i]! >= 0 && this.tick - this.agentRanRedAt[i]! < CHAOS_EMOTE_TICKS) {
      return Emote.ranRed;
    }
    if (this.agentLookUntil[i]! > this.tick) return Emote.distracted;
    if (chaos === ChaosType.laneWeaver && this.agentGlideLeft[i]! > 0) return Emote.weaving;
    if (
      chaos === ChaosType.speeder &&
      this.agentV[i]! > this.laneSpeed[lane]! * SPEEDING_EMOTE_SHARE
    ) {
      return Emote.speeding;
    }
    return Emote.none;
  }

  private updateSignals(): void {
    for (let sig = 0; sig < this.signals.length; sig++) {
      const timing = this.signals[sig]!;
      let t = (this.tick + timing.offsetDs) % timing.cycleDs;
      let phase = 0;
      let stage = 2;
      for (let p = 0; p < timing.greenDs.length; p++) {
        phase = p;
        if (t < timing.greenDs[p]!) {
          stage = 0;
          break;
        }
        t -= timing.greenDs[p]!;
        if (t < timing.amberDs[p]!) {
          stage = 1;
          break;
        }
        t -= timing.amberDs[p]!;
        if (t < timing.allRedDs[p]!) {
          stage = 2;
          break;
        }
        t -= timing.allRedDs[p]!;
      }
      this.signalActivePhase[sig] = phase;
      this.signalStage[sig] = stage;
      if (stage === 1) this.signalAmberStart[sig] = this.tick - t;
      else if (stage === 2) this.signalAmberStart[sig] = this.tick - timing.amberDs[phase]! - t;
    }
    for (let k = 0; k < this.signalledConnectors.length; k++) {
      const lane = this.signalledConnectors[k]!;
      const sig = this.connectorSignal[lane]!;
      const stage = this.signalStage[sig];
      const phase = this.signalActivePhase[sig]!;
      const phases = this.connectorPhases[lane]!;
      // A movement green in the next phase too stays green through this one's amber and all-red.
      const next = (phase + 1) % this.signals[sig]!.greenDs.length;
      const light = !((phases >>> phase) & 1)
        ? LaneSignal.red
        : stage === 0 || (phases >>> next) & 1
          ? LaneSignal.green
          : stage === 1
            ? LaneSignal.amber
            : LaneSignal.red;
      if (light !== this.laneSignal[lane]) this.laneSignalSince[lane] = this.tick;
      this.laneSignal[lane] = light;
    }
  }

  private fillBuckets(): void {
    const buckets = this.buckets;
    for (let lane = 0; lane < this.laneCount; lane++) {
      buckets[lane]!.length = 0;
      this.ghosts[lane]!.length = 0;
    }
    for (let i = 0; i < this.agentCount; i++) {
      buckets[this.agentLane[i]!]!.push(i);
      if (this.agentGlideFrom[i]! >= 0) this.ghosts[this.agentGlideFrom[i]!]!.push(i);
    }
    const s = this.agentS;
    for (let lane = 0; lane < this.laneCount; lane++) {
      const bucket = buckets[lane]!;
      // Front-most first; ties broken by agent index so the order is deterministic.
      if (bucket.length > 1) bucket.sort((a, b) => s[b]! - s[a]! || a - b);
    }
  }

  private consider(gap: number, rate: number, agent = -1): void {
    if (gap < this.gapOut) {
      this.gapOut = gap;
      this.rateOut = rate;
      this.gapAgent = agent;
    }
  }

  private computeAccelerations(): void {
    const s = this.agentS;
    const v = this.agentV;
    const length = this.agentLength;
    for (let lane = 0; lane < this.laneCount; lane++) {
      const bucket = this.buckets[lane]!;
      for (let k = 0; k < bucket.length; k++) {
        const i = bucket[k]!;
        this.gapOut = Number.POSITIVE_INFINITY;
        this.rateOut = 0;
        this.gapAgent = -1;
        // A follower stopping for an amber or red light brakes for the line,
        // though the car ahead goes on (see `followerGate`).
        let stopLine = Number.POSITIVE_INFINITY;
        if (k > 0) {
          const leader = bucket[k - 1]!;
          this.consider(s[leader]! - length[leader]! - s[i]!, v[i]! - v[leader]!, leader);
          if (!this.agentGate[i] && !this.laneIsConnector[lane]) {
            stopLine = this.laneLength[lane]! - s[i]! - STOP_LINE_BUFFER_M;
          }
        } else {
          this.lookAhead(i, lane);
        }
        if (this.ghosts[lane]!.length > 0) this.behindGlides(i, lane);
        if (this.agentGlideFrom[i]! >= 0) this.clearOfOldLane(i);
        if (this.laneIsConnector[lane]) this.yieldAtMerge(i, lane);
        const desired = this.laneSpeed[lane]! * this.agentDesired[i]!;
        const idm = this.agentChaos[i] === ChaosType.speeder ? this.speederIdm : this.idm;
        let acc = idmAcceleration(v[i]!, desired, this.gapOut, this.rateOut, idm);
        if (stopLine < Number.POSITIVE_INFINITY) {
          acc = Math.min(acc, idmAcceleration(v[i]!, desired, stopLine, v[i]!, idm));
        }
        acc = Math.min(acc, this.slowForLimit(i, lane));
        if (this.laneBeside[lane]) acc = this.mergeCourtesy(i, lane, desired, acc);
        if (this.agentLookUntil[i]! > this.tick) acc = this.lookingAway(i, acc);
        if (this.agentBrokenAt[i]! >= 0) acc = -Math.min(BREAKDOWN_DECEL, v[i]! / DT);
        // A responder stops at its scene and stays while it works (A19).
        const work = this.agentWork[i];
        if (work === Work.responding) acc = Math.min(acc, this.sceneStop(i, lane, desired, idm));
        else if (work === Work.onScene) acc = -Math.min(BREAKDOWN_DECEL, v[i]! / DT);
        // A wreck doesn't move (A17); anyone else braking hard for a chaos driver may note a near-miss.
        if (this.agentCrashedAt[i]! >= 0) acc = 0;
        else if (this.incidentsOn) this.noteNearMiss(i, acc);
        this.agentAcc[i] = acc;
      }
    }
  }

  /**
   * A distracted driver looking away (A16) doesn't react: it keeps last
   * tick's acceleration, or stays put if it was waiting, until whatever is
   * ahead is within LAST_MOMENT_S of its speed (plus the stopping gap). Then
   * it brakes, late and hard.
   */
  private lookingAway(i: number, acc: number): number {
    const v = this.agentV[i]!;
    if (this.gapOut < this.idm.minGap + v * LAST_MOMENT_S) return acc;
    if (v < STOPPED_SPEED) return Math.min(acc, 0);
    return Math.max(acc, this.agentAcc[i]!);
  }

  /** Cars gliding out of `lane` still take up room in it: car `i` stays behind them. */
  private behindGlides(i: number, lane: number): void {
    const ghosts = this.ghosts[lane]!;
    const s = this.agentS[i]!;
    for (let k = 0; k < ghosts.length; k++) {
      const j = ghosts[k]!;
      const at = this.agentS[j]! + this.agentGlideDelta[j]!;
      if (j !== i && at > s) {
        this.consider(at - this.agentLength[j]! - s, this.agentV[i]! - this.agentV[j]!, j);
      }
    }
  }

  /** A gliding car is still partly in its old lane, so it keeps clear of the cars ahead there. */
  private clearOfOldLane(i: number): void {
    const at = this.agentS[i]! + this.agentGlideDelta[i]!;
    this.neighbours(this.agentGlideFrom[i]!, at, i);
    if (this.ahead < 0) return;
    this.consider(
      this.aheadS - this.agentLength[this.ahead]! - at,
      this.agentV[i]! - this.agentV[this.ahead]!,
      this.ahead,
    );
  }

  /**
   * Lane-change manners (decided 2026-10-29): a car eases off to make room for
   * one that has to merge in ahead of it, braking no harder than is
   * comfortable; and a car still looking for a gap into the lane it needs
   * slows down near the line, so a gap can open beside it.
   */
  private mergeCourtesy(i: number, lane: number, desired: number, acc: number): number {
    const v = this.agentV[i]!;
    const merging = this.agentYieldTo[i]!;
    if (merging >= 0) {
      const gap = this.agentChangeS[merging]! - this.agentLength[merging]! - this.agentS[i]!;
      const room = idmAcceleration(v, desired, gap, v - this.agentV[merging]!, this.idm);
      acc = Math.min(acc, Math.max(room, -this.idm.comfortDecel));
    }
    const target = this.agentTarget[i]!;
    const toLine = this.toStopLine(i);
    if (target >= 0 && toLine < URGENT_M && !this.groups.toward[lane]!.has(target)) {
      const share = (toLine - GIVE_UP_M) / (URGENT_M - GIVE_UP_M);
      const search = Math.max(SEARCH_SPEED, desired * share);
      const slow = idmAcceleration(v, search, Number.POSITIVE_INFINITY, 0, this.idm);
      acc = Math.min(acc, Math.max(slow, -this.idm.comfortDecel));
    }
    return acc;
  }

  /**
   * Slow down before a lower speed limit ahead (a turn, mostly), so the car
   * reaches the next lane at its limit instead of braking hard inside it.
   * Returns the deceleration that takes, or +Infinity when none is needed.
   */
  private slowForLimit(i: number, lane: number): number {
    const next = this.agentNext[i]!;
    if (next < 0) return Number.POSITIVE_INFINITY;
    const v = this.agentV[i]!;
    const limit = this.laneSpeed[next]! * this.agentDesired[i]!;
    if (v <= limit) return Number.POSITIVE_INFINITY;
    const toEnd = Math.max(this.laneLength[lane]! - this.agentS[i]!, 1);
    const decel = (v * v - limit * limit) / (2 * toEnd);
    return decel < SLOW_FOR_LIMIT_DECEL ? Number.POSITIVE_INFINITY : -decel;
  }

  /** Leader search for the front-most vehicle on a lane: stop line, then lanes ahead. */
  private lookAhead(i: number, lane: number): void {
    const s = this.agentS;
    const v = this.agentV[i]!;
    const toEnd = this.laneLength[lane]! - s[i]!;
    const next = this.agentNext[i]!;
    if (next < 0) {
      this.consider(toEnd, v);
      return;
    }
    if (!this.laneIsConnector[lane] && !this.agentGate[i]) {
      // Not this car's turn into the junction (A8): the stop line is its leader.
      this.consider(toEnd - STOP_LINE_BUFFER_M, v);
      return;
    }
    this.behindParting(i, lane);
    let offset = toEnd;
    let ahead = next;
    for (let depth = 0; depth < LOOKAHEAD_LANES && ahead >= 0; depth++) {
      const bucket = this.buckets[ahead]!;
      if (bucket.length > 0) {
        const last = bucket[bucket.length - 1]!;
        this.consider(offset + s[last]! - this.agentLength[last]!, v - this.agentV[last]!, last);
        return;
      }
      offset += this.laneLength[ahead]!;
      const successors = this.laneSuccessors[ahead]!;
      ahead = this.laneIsConnector[ahead] && successors.length > 0 ? successors[0]! : -1;
    }
  }

  /**
   * A car that left the same lane by another turn is still in front of this
   * one until their paths part (the junction tables' `parting`), so the front
   * car on a lane, or on a connector, follows it until then: turns leaving the
   * end of its lane ahead, and on a connector, those that left the lane it
   * came from. On a roundabout both apply, as each ring segment branches at
   * its end onto the next segment and an exit.
   */
  private behindParting(i: number, lane: number): void {
    const next = this.agentNext[i]!;
    if (next >= 0 && this.laneSuccessors[lane]!.length > 1) {
      this.behindTurns(i, lane, next, this.agentS[i]! - this.laneLength[lane]!);
    }
    if (this.laneIsConnector[lane]) {
      const origin = this.junctions.predecessors[lane]![0] ?? -1;
      if (origin >= 0) this.behindTurns(i, origin, lane, this.agentS[i]!);
    }
  }

  /** Follow the nearest car ahead that left `origin` by a turn other than `mine`, until their paths part; `at` is this car's front, measured from where the turns leave `origin`. */
  private behindTurns(i: number, origin: number, mine: number, at: number): void {
    const J = this.junctions;
    const turns = this.laneSuccessors[origin]!;
    for (let k = 0; k < turns.length; k++) {
      const d = turns[k]!;
      if (d === mine || J.parting[d]! <= 0) continue;
      const bucket = this.buckets[d]!;
      // From the back of that connector forward: the first car ahead is the nearest.
      for (let m = bucket.length - 1; m >= 0; m--) {
        const j = bucket[m]!;
        const rear = this.agentS[j]! - this.agentLength[j]!;
        if (rear >= J.parting[d]!) break;
        if (this.agentS[j]! <= at) continue;
        this.consider(rear - at, this.agentV[i]! - this.agentV[j]!, j);
        break;
      }
    }
  }

  /** On a connector, yield to vehicles on other connectors that are closer to the shared exit lane. */
  private yieldAtMerge(i: number, lane: number): void {
    const successors = this.laneSuccessors[lane]!;
    if (successors.length === 0) return;
    const feeders = this.laneFeeders[successors[0]!]!;
    if (feeders.length < 2) return;
    const s = this.agentS;
    const mine = this.laneLength[lane]! - s[i]!;
    for (let f = 0; f < feeders.length; f++) {
      const feeder = feeders[f]!;
      if (feeder === lane) continue;
      const bucket = this.buckets[feeder]!;
      for (let k = 0; k < bucket.length; k++) {
        const j = bucket[k]!;
        const theirs = this.laneLength[feeder]! - s[j]!;
        if (theirs < mine || (theirs === mine && j < i)) {
          this.consider(mine - theirs - this.agentLength[j]!, this.agentV[i]! - this.agentV[j]!, j);
        }
      }
    }
  }

  private integrate(): void {
    const s = this.agentS;
    const v = this.agentV;
    for (let i = 0; i < this.agentCount; i++) {
      const a = this.agentAcc[i]!;
      const v0 = v[i]!;
      const v1 = v0 + a * DT;
      if (v1 < 0) {
        // Comes to a stop within this tick.
        s[i]! += a < 0 ? -(v0 * v0) / (2 * a) : 0;
        v[i] = 0;
      } else {
        s[i]! += v0 * DT + 0.5 * a * DT * DT;
        v[i] = v1;
      }
    }
  }

  private advanceLanes(): void {
    const s = this.agentS;
    for (let i = 0; i < this.agentCount; i++) {
      let lane = this.agentLane[i]!;
      while (s[i]! > this.laneLength[lane]!) {
        const next = this.agentNext[i]!;
        if (next < 0) {
          s[i] = this.laneLength[lane]!;
          this.agentV[i] = 0;
          break;
        }
        s[i]! -= this.laneLength[lane]!;
        this.onLaneEnter?.({
          tick: this.tick,
          agent: i,
          fromLane: lane,
          toLane: next,
          signal: this.laneSignal[next]!,
        });
        // A red-light runner that chose to go through on red (A16), or to roll
        // through a stop sign, shows it and takes its risk.
        const running = this.agentRunning[i]!;
        if (
          running === ROLLS_STOP ||
          (running === RUNS_LIGHT && this.laneSignal[next] === LaneSignal.red)
        ) {
          this.agentRanRedAt[i] = this.tick;
          this.agentRanStop[i] = running === ROLLS_STOP ? 1 : 0;
          this.agentSpotted[i] = 1;
          if (running === ROLLS_STOP) this.agentStopsRolled[i]!++;
          else this.agentRedsRun[i]!++;
        }
        if (this.laneIsConnector[next] && !this.laneIsConnector[lane]) {
          // Leaving the approach: its time in the queue is its wait at this junction.
          const at = lane * CONGESTION_SLOTS + this.diagSlot;
          this.diagWaitSum[at]! += this.agentSlowTicks[i]!;
          this.diagRedSum[at]! += this.agentRedTicks[i]!;
          this.diagWaitCount[at]!++;
        }
        // Leaving a junction where three or more roads meet (not a dead end or a bend).
        if (this.laneIsConnector[lane] && !this.laneIsConnector[next]) {
          const node = this.junctions.node[lane]!;
          if (node >= 0 && this.nodeIsJunction[node]) this.leaveJunction(i, this.nodeIds[node]!);
        }
        this.agentJoinFree[i]! += this.laneFree[next]!;
        lane = next;
        this.agentLane[i] = lane;
        if (this.groups.group[lane]! >= 0) {
          this.agentSlowTicks[i] = 0;
          this.agentRedTicks[i] = 0;
          this.enterRoad(i, lane);
        }
        this.agentNext[i] = this.nextToward(lane, this.agentTarget[i]!);
        this.resetApproach(i);
        this.agentChangeTo[i] = -1;
        this.agentChangeAge[i] = 0;
        this.agentGlideFrom[i] = -1;
        this.agentGlideLeft[i] = 0;
      }
    }
  }

  /**
   * Diagnostics (A27), from this tick's junction decisions: per approach lane,
   * its queue, and whether its front car is a starved left turn, is held with
   * no room past the junction, or waits at red while nobody crosses. Read
   * only by inspect and the junction causes.
   */
  private noteHolds(): void {
    const J = this.junctions;
    const v = this.agentV;
    this.nodeServed.fill(0);
    this.nodeGreen.fill(0);
    for (let lane = 0; lane < this.laneCount; lane++) {
      if (!this.laneIsConnector[lane]) continue;
      if (this.buckets[lane]!.length > 0) this.nodeServed[J.node[lane]!] = 1;
      if (J.control[lane] === Control.signal && this.laneSignal[lane] === LaneSignal.green) {
        this.nodeGreen[J.node[lane]!] = 1;
      }
    }
    for (let i = 0; i < this.agentCount; i++) {
      if (v[i]! >= STOPPED_FLAG_SPEED) this.agentStillSince[i] = -1;
      else if (this.agentStillSince[i]! < 0) this.agentStillSince[i] = this.tick;
      if (v[i]! < QUEUE_SPEED && !this.laneIsConnector[this.agentLane[i]!])
        this.agentSlowTicks[i]!++;
      this.agentPace[i]! += (v[i]! - this.agentPace[i]!) * PACE_GAIN;
    }
    for (let node = 0; node < this.nodeApproaches.length; node++) {
      for (const lane of this.nodeApproaches[node]!) {
        const bucket = this.buckets[lane]!;
        let queued = 0;
        let redTicks = 0;
        for (let k = 0; k < bucket.length; k++) {
          if (v[bucket[k]!]! >= QUEUE_SPEED) continue;
          queued++;
          redTicks += this.agentRedTicks[bucket[k]!]!;
        }
        this.laneQueued[lane] = queued;
        this.laneQueueRedS[lane] =
          queued >= LONG_RED_MIN_CARS ? redTicks / queued / SIM_TICK_HZ : -1;
        const head = bucket[0];
        if (head === undefined) continue;
        const c = this.agentNext[head]!;
        if (c < 0 || !this.laneIsConnector[c]) continue;
        const at = lane * CONGESTION_SLOTS + this.diagSlot;
        const held = this.agentHeld[head]!;
        if (
          held === Held.oncoming &&
          J.control[c] === Control.signal &&
          this.laneSignal[c] === LaneSignal.green &&
          // Oncoming cars that are themselves held up leave no gap, but that
          // is their hold-up's doing, not a lack of gaps in traffic.
          this.agentHeldMoving[head] === 1
        ) {
          this.diagStarved[at]!++;
        } else if (held === Held.noRoom) {
          const from = this.queueSource(c);
          if (from >= 0 && from !== node) {
            this.diagSpill[at]!++;
            this.diagSpillFrom[lane] = from;
          }
        } else if (held === Held.redLight) {
          // Its queue's wait for the green, car by car.
          for (let k = 0; k < bucket.length; k++) {
            if (v[bucket[k]!]! < QUEUE_SPEED) this.agentRedTicks[bucket[k]!]!++;
          }
          // Red while another road has a green nobody is using. An all-red
          // interval isn't that: nobody could be crossing.
          if (!this.nodeServed[node] && this.nodeGreen[node]) this.diagWastedRed[at]!++;
        }
      }
    }
  }

  /**
   * The node the queue past connector `c` comes from, when that is certain:
   * the lane `c` leads onto ends at another junction; its front car is held
   * at that junction's line; every car behind it, back to this junction, is
   * queued close behind the one ahead; and no wreck or breakdown is among
   * them (a queue behind an incident isn't the next junction's doing).
   * Else -1.
   */
  private queueSource(c: number): number {
    const exit = this.laneSuccessors[c]![0];
    if (exit === undefined) return -1;
    const beyond = this.laneSuccessors[exit]![0];
    if (beyond === undefined || !this.laneIsConnector[beyond]) return -1;
    const bucket = this.buckets[exit]!;
    const front = bucket[0];
    if (front === undefined || this.agentHeld[front] === Held.none) return -1;
    if (this.laneLength[exit]! - this.agentS[front]! > SPILL_QUEUE_HEAD_M) return -1;
    for (let k = 0; k < bucket.length; k++) {
      const j = bucket[k]!;
      if (this.standing(j)) return -1;
      if (this.agentV[j]! >= QUEUE_SPEED) return -1;
      if (k === 0) continue;
      const ahead = bucket[k - 1]!;
      if (this.agentS[ahead]! - this.agentLength[ahead]! - this.agentS[j]! > QUEUE_GAP_M) return -1;
    }
    return this.junctions.node[beyond]!;
  }

  /** Approach lane `lane`'s figures over the window (see `ApproachStats`). */
  private approachStats(lane: number): ApproachStats {
    let starved = 0;
    let spill = 0;
    let wasted = 0;
    let waitSum = 0;
    let redSum = 0;
    let waitCount = 0;
    for (let k = lane * CONGESTION_SLOTS; k < (lane + 1) * CONGESTION_SLOTS; k++) {
      starved += this.diagStarved[k]!;
      spill += this.diagSpill[k]!;
      wasted += this.diagWastedRed[k]!;
      waitSum += this.diagWaitSum[k]!;
      redSum += this.diagRedSum[k]!;
      waitCount += this.diagWaitCount[k]!;
    }
    // Still going on: seen since the refresh before last (5 to 10 s ago).
    const now = lane * CONGESTION_SLOTS + this.diagSlot;
    const before =
      lane * CONGESTION_SLOTS + ((this.diagSlot + CONGESTION_SLOTS - 1) % CONGESTION_SLOTS);
    const going = (ticks: Int32Array): boolean => ticks[now]! + ticks[before]! > 0;
    const queued = this.laneQueued[lane]!;
    // The turn lane overflows: it is for left turns only, and in the window
    // cars beside it wanted in while it had no room for one more.
    const leftOnly = this.laneSuccessors[lane]!.every((c) => this.junctions.rank[c] === 2);
    let overflow = 0;
    for (let k = lane * CONGESTION_SLOTS; k < (lane + 1) * CONGESTION_SLOTS; k++) {
      overflow += this.diagOverflow[k]!;
    }
    const from = this.diagSpillFrom[lane]!;
    return {
      roadId: this.laneRoadId[lane] ?? '',
      queued,
      waitS: waitCount > 0 ? waitSum / waitCount / SIM_TICK_HZ : -1,
      // The cars that left, or the cars waiting now, whichever have waited longer.
      redWaitS: Math.max(
        waitCount >= LONG_RED_MIN_CARS ? redSum / waitCount / SIM_TICK_HZ : -1,
        this.laneQueueRedS[lane]!,
      ),
      starvedTicks: going(this.diagStarved) ? starved : 0,
      starvedBlocks: leftOnly && overflow >= OVERFLOW_CARS,
      spillTicks: going(this.diagSpill) ? spill : 0,
      spillFromNodeId: from >= 0 ? (this.nodeIds[from] ?? null) : null,
      wastedRedTicks: going(this.diagWastedRed) ? wasted : 0,
    };
  }

  /** Every refresh: move the diagnostics window on, and pick the junctions to pin. */
  private refreshDiagnostics(): void {
    const scored: { node: number; score: number; cause: JunctionCause | null }[] = [];
    const pinned = new Set(this.pins.map((pin) => pin.nodeId));
    for (let node = 0; node < this.nodeApproaches.length; node++) {
      this.nodeCause[node] = null;
      if (!this.nodeIsJunction[node]) continue;
      const stats = this.nodeApproaches[node]!.map((lane) => this.approachStats(lane));
      const cause = junctionCause(stats);
      this.nodeCause[node] = cause;
      if (!cause && !isBusy(stats, pinned.has(this.nodeIds[node]!))) continue;
      scored.push({ node, score: junctionScore(stats), cause });
    }
    scored.sort((a, b) => b.score - a.score || a.node - b.node);
    this.pins = scored.slice(0, MAX_PINS).map(({ node, cause }) => ({
      nodeId: this.nodeIds[node]!,
      ...(cause ? { cause } : {}),
    }));
    this.diagSlot = (this.diagSlot + 1) % CONGESTION_SLOTS;
    for (let lane = 0; lane < this.laneCount; lane++) {
      const at = lane * CONGESTION_SLOTS + this.diagSlot;
      this.diagStarved[at] = 0;
      this.diagSpill[at] = 0;
      this.diagWastedRed[at] = 0;
      this.diagOverflow[at] = 0;
      this.diagWaitSum[at] = 0;
      this.diagRedSum[at] = 0;
      this.diagWaitCount[at] = 0;
    }
  }

  /** The junctions flagged for hint pins as of the last refresh, worst first (C12). */
  get hintPins(): readonly HintPin[] {
    return this.pins;
  }

  /** Whether agent `i` is a chaos driver the player has seen misbehave (C13). */
  isSpotted(i: number): boolean {
    return this.agentSpotted[i] === 1 && this.agentChaos[i] !== ChaosType.none;
  }

  /**
   * What junction `nodeId` is doing, for tap-for-details: its control, each
   * arriving road's queue and average wait, and its cause when one is certain.
   * Null for an unknown node.
   */
  inspectNode(nodeId: string): NodeInsight | null {
    const node = this.nodeIds.indexOf(nodeId);
    if (node < 0) return null;
    const stats = this.nodeApproaches[node]!.map((lane) => this.approachStats(lane));
    const byRoad = new Map<string, { queued: number; waitSum: number; weight: number }>();
    this.nodeApproaches[node]!.forEach((lane, k) => {
      const s = stats[k]!;
      const road = byRoad.get(s.roadId) ?? { queued: 0, waitSum: 0, weight: 0 };
      road.queued += s.queued;
      let count = 0;
      for (let m = lane * CONGESTION_SLOTS; m < (lane + 1) * CONGESTION_SLOTS; m++) {
        count += this.diagWaitCount[m]!;
      }
      if (s.waitS >= 0) {
        road.waitSum += s.waitS * count;
        road.weight += count;
      }
      byRoad.set(s.roadId, road);
    });
    const approaches: InspectedApproach[] = [...byRoad].map(([roadId, road]) => ({
      roadId,
      queued: road.queued,
      ...(road.weight > 0
        ? { averageWaitS: Math.round((road.waitSum / road.weight) * 10) / 10 }
        : {}),
      pedestriansWaiting: 0,
    }));
    // The cause as of the last refresh, the one its pin shows (C12): a card
    // opened from a pin never says something else.
    const cause = this.nodeCause[node];
    return { control: this.nodeControls[node]!, approaches, ...(cause ? { cause } : {}) };
  }

  /**
   * What the car with frame id `agentId` is doing and why, for
   * tap-for-details. Null when it has left the map.
   */
  inspectAgent(agentId: number): AgentInsight | null {
    const i = this.agentId.indexOf(agentId);
    if (i < 0) return null;
    // Between ticks the buckets may be a tick old (cars arrive and leave).
    this.fillBuckets();
    const still = this.agentStillSince[i]!;
    const insight: AgentInsight = {
      ...this.activityOf(i),
      stoppedS: still >= 0 ? (this.tick - still) / SIM_TICK_HZ : 0,
      trip: this.agentTrip[i]!,
    };
    if (this.isSpotted(i)) {
      insight.chaos = {
        type: CHAOS_NAMES[this.agentChaos[i]!]!,
        redsRun: this.agentRedsRun[i]!,
        stopSignsRolled: this.agentStopsRolled[i]!,
        nearMisses: this.agentNearMisses[i]!,
      };
    }
    return insight;
  }

  /** Car `i`'s activity, the reason for it, and who or what is behind it. */
  private activityOf(i: number): Omit<AgentInsight, 'stoppedS' | 'trip' | 'chaos'> {
    const incident = this.agentIncident[i]!;
    const ofIncident = incident >= 0 ? { incidentId: incident } : {};
    // A tow truck or road crew (A19): on its way, at work, or going back.
    const work = this.agentWork[i];
    if (work !== Work.none) {
      const job = this.jobs[this.agentJob[i]!]!;
      const of = { incidentId: job.incident };
      if (work === Work.responding) return { activity: 'responding', ...of };
      if (work === Work.onScene) return { activity: 'on_scene', ...of };
      return { activity: job.towing ? 'towing' : 'returning', ...of };
    }
    if (this.agentCrashedAt[i]! >= 0) {
      return { activity: 'crashed', reason: 'waiting_for_tow', ...ofIncident };
    }
    if (this.agentBrokenAt[i]! >= 0) {
      return { activity: 'broken_down', reason: 'waiting_for_tow', ...ofIncident };
    }
    // A car that drove on from a near-miss keeps the link to it.
    if (this.agentGlideLeft[i]! > 0) return { activity: 'changing_lanes', ...ofIncident };
    const held = this.agentHeld[i]!;
    if (held !== Held.none) {
      const [activity, reason] = HELD_ACTIVITY[held]!;
      const by = this.agentHeldBy[i]!;
      return { activity, reason, ...(by >= 0 ? { causeAgentId: by } : {}), ...ofIncident };
    }
    if (this.agentV[i]! < QUEUE_SPEED) {
      // In a queue: behind whom, and is a wreck or breakdown at the front of it?
      let ahead = this.carAhead(i);
      const leader = ahead;
      for (let hops = 0; ahead >= 0 && hops < QUEUE_LOOK_CARS; hops++) {
        if (this.standing(ahead)) {
          const theirs = this.agentIncident[ahead]!;
          return {
            activity: 'queued',
            reason: 'blocked_lane',
            causeAgentId: this.agentId[ahead]!,
            ...(theirs >= 0 ? { incidentId: theirs } : {}),
          };
        }
        const heldAhead = this.agentHeld[ahead]!;
        if (heldAhead === Held.redLight) {
          return { activity: 'waiting_at_signal', reason: 'red_light', ...ofIncident };
        }
        if (heldAhead !== Held.none || this.agentV[ahead]! >= QUEUE_SPEED) break;
        ahead = this.carAhead(ahead);
      }
      if (leader >= 0) {
        return {
          activity: 'queued',
          reason: 'traffic_ahead',
          causeAgentId: this.agentId[leader]!,
          ...ofIncident,
        };
      }
    }
    if (this.agentChangeTo[i]! >= 0) {
      return { activity: 'changing_lanes', reason: 'no_gap', ...ofIncident };
    }
    return { activity: 'driving', ...ofIncident };
  }

  /** The car directly ahead of `i` within QUEUE_GAP_M, in its lane or the next one on its way; -1 for none. */
  private carAhead(i: number): number {
    const lane = this.agentLane[i]!;
    const bucket = this.buckets[lane]!;
    const k = bucket.indexOf(i);
    if (k > 0) {
      const j = bucket[k - 1]!;
      return this.agentS[j]! - this.agentLength[j]! - this.agentS[i]! <= QUEUE_GAP_M ? j : -1;
    }
    const next = this.agentNext[i]!;
    if (next < 0) return -1;
    const beyond = this.buckets[next]!;
    const j = beyond[beyond.length - 1];
    if (j === undefined) return -1;
    const gap = this.laneLength[lane]! - this.agentS[i]! + this.agentS[j]! - this.agentLength[j]!;
    return gap <= QUEUE_GAP_M ? j : -1;
  }

  /** A new lane means a new approach to the junction ahead. */
  private resetApproach(i: number): void {
    this.agentArrivedAt[i] = -1;
    this.agentStoppedAt[i] = -1;
    this.agentCommitted[i] = 0;
    this.agentGate[i] = 1;
    this.agentRunning[i] = 0;
  }

  /** Glides run their course; a car that finishes one waits CALM_TICKS before weighing another. */
  private updateGlides(): void {
    for (let i = 0; i < this.agentCount; i++) {
      // A wreck's glide stays frozen where the crash caught it (A17).
      if (this.agentGlideLeft[i] === 0 || this.agentCrashedAt[i]! >= 0) continue;
      this.agentGlideLeft[i]!--;
      if (this.agentGlideLeft[i] === 0) {
        this.agentGlideFrom[i] = -1;
        // A lane weaver (A16) is ready to go again at once.
        const calm = this.agentChaos[i] === ChaosType.laneWeaver ? 0 : CALM_TICKS;
        this.agentCalmUntil[i] = this.tick + calm;
      }
    }
  }

  /**
   * Give-way at junctions (A8), decided from the state at the start of the
   * tick so the order agents are visited in doesn't matter: for the front car
   * on each road lane, whether it may enter the connector it is heading for.
   * A closed gate makes the stop line its leader.
   */
  private updateApproaches(): void {
    const J = this.junctions;
    const v = this.agentV;
    for (const list of this.waiting) list.length = 0;
    this.agentHeld.fill(Held.none);
    this.agentHeldBy.fill(-1);
    this.agentHeldMoving.fill(0);
    const heads: number[] = [];
    for (let lane = 0; lane < this.laneCount; lane++) {
      if (this.laneIsConnector[lane]) continue;
      const bucket = this.buckets[lane]!;
      if (bucket.length === 0) continue;
      for (let k = 1; k < bucket.length; k++) {
        const gate = this.followerGate(bucket[k]!);
        this.agentGate[bucket[k]!] = gate;
        if (!gate) this.agentHeld[bucket[k]!] = Held.redLight;
      }
      const i = bucket[0]!;
      const c = this.agentNext[i]!;
      if (c < 0 || !this.laneIsConnector[c]) continue;
      const toLine = this.toStopLine(i);
      const stopping = (v[i]! * v[i]!) / (2 * this.idm.comfortDecel);
      if (toLine > Math.max(DECISION_RANGE_M, stopping + DECISION_RANGE_M / 2)) {
        this.agentGate[i] = 1;
        continue;
      }
      if (this.agentArrivedAt[i]! < 0 && toLine < ARRIVAL_RANGE_M) {
        this.agentArrivedAt[i] = this.tick;
      }
      if (
        this.agentStoppedAt[i]! < 0 &&
        toLine < this.idm.minGap + STOPPED_MARGIN_M &&
        v[i]! < STOPPED_SPEED &&
        this.mustStop(c)
      ) {
        this.agentStoppedAt[i] = this.tick;
      }
      heads.push(i);
      this.waiting[J.node[c]!]!.push(i);
    }
    // Decisions read commitments as they stood at the start of the tick, so the
    // order lanes are visited in can't matter.
    if (this.committedBefore.length !== this.agentCount) {
      this.committedBefore = new Uint8Array(this.agentCount);
    }
    this.committedBefore.set(this.agentCommitted);
    for (const i of heads) {
      const toLine = this.toStopLine(i);
      // A car that may go keeps going only while it can no longer stop comfortably
      // before the line; one that slows or is held decides again every tick. A left
      // turn finishing through its amber and all-red goes on once it has pulled
      // away, as it would from inside the junction, even after the next green.
      const stopping = (v[i]! * v[i]!) / (2 * this.idm.comfortDecel);
      const committed = this.agentCommitted[i]!;
      if (committed >= FINISHING_LEFT || (committed && toLine < stopping)) continue;
      this.agentCommitted[i] = 0;
      const c = this.agentNext[i]!;
      const open = this.mayEnter(i, c, toLine);
      this.agentGate[i] = open ? 1 : 0;
      if (!open) {
        this.agentHeld[i] = this.heldWhy;
        this.agentHeldBy[i] = this.heldBy;
        this.agentHeldMoving[i] = this.heldMoving;
      }
      if (open && this.waitedLong(i, c)) this.agentCommitted[i] = LET_IN;
      else if (open && toLine < stopping) this.agentCommitted[i] = 1;
      else if (open && this.finishingLeft(i, c, toLine)) this.agentCommitted[i] = FINISHING_LEFT;
    }
  }

  /**
   * Gate for car `j` behind the front car of its lane. Its driver sees the
   * light too: at amber or red, if it can still stop comfortably before the
   * line, it stops there (1 = may follow, 0 = stop), even if the car ahead
   * goes on. Before, only the front car decided, so a platoon followed it
   * through the amber and into the red one car after another, and a left
   * turn waiting for oncoming traffic to stop never got its turn (decided
   * 2026-11-05). Elsewhere a follower follows; the front car decides.
   */
  private followerGate(j: number): number {
    const c = this.agentNext[j]!;
    if (c < 0 || !this.laneIsConnector[c] || this.junctions.control[c] !== Control.signal) return 1;
    if (this.laneSignal[c] === LaneSignal.green) return 1;
    const v = this.agentV[j]!;
    return this.toStopLine(j) > (v * v) / (2 * this.idm.comfortDecel) ? 0 : 1;
  }

  private toStopLine(i: number): number {
    return this.laneLength[this.agentLane[i]!]! - this.agentS[i]! - STOP_LINE_BUFFER_M;
  }

  /**
   * Whether car `i`, waiting at the line to turn left onto signalled connector
   * `c`, was already there a second before its light turned amber, and that
   * phase hasn't yet handed over to the next. It may then finish the turn
   * through the amber and the all-red, as a driver waiting inside the junction
   * would (decided 2026-11-05); oncoming traffic that can still stop doesn't
   * hold it back (see `arrivingSoon`). A car that stopped for the amber, or
   * the all-red before its own green, doesn't count.
   */
  private finishingLeft(i: number, c: number, toLine: number): boolean {
    const sig = this.connectorSignal[c]!;
    if (sig < 0 || this.junctions.rank[c] !== 2) return false;
    if (toLine >= this.idm.minGap + STOPPED_MARGIN_M) return false;
    const stage = this.signalStage[sig]!;
    if (stage === 0 || !((this.connectorPhases[c]! >>> this.signalActivePhase[sig]!) & 1)) {
      return false;
    }
    const arrived = this.agentArrivedAt[i]!;
    return arrived >= 0 && arrived + SIM_TICK_HZ <= this.signalAmberStart[sig]!;
  }

  /**
   * Whether car `i` has stood at the line for so long that others let it in:
   * at a two-way stop, on the stopping road or turning left off the road that
   * keeps going; with no signs, on any road.
   */
  private waitedLong(i: number, c: number): boolean {
    const J = this.junctions;
    const control = J.control[c];
    if (control !== Control.stop && control !== Control.none) return false;
    if (J.priority[c] && J.rank[c] !== 2) return false;
    const since = this.mustStop(c) ? this.agentStoppedAt[i]! : this.agentArrivedAt[i]!;
    return (
      since >= 0 &&
      this.tick - since >= LET_IN_AFTER_TICKS &&
      this.agentV[i]! < STOPPED_SPEED &&
      this.toStopLine(i) < this.idm.minGap + STOPPED_MARGIN_M
    );
  }

  /** With no signs, whether car `i` came to the line before every other long waiter whose path it meets. */
  private waitedLongest(i: number, c: number): boolean {
    return this.waiting[this.junctions.node[c]!]!.every((j) => {
      const b = this.agentNext[j]!;
      if (j === i || !this.conflict(c, b) || !this.waitedLong(j, b)) return true;
      const later = this.agentArrivedAt[j]! - this.agentArrivedAt[i]!;
      return later > 0 || (later === 0 && this.agentLane[j]! > this.agentLane[i]!);
    });
  }

  /** Whether a car heading for connector `b` has waited long too: with right of way, it goes first. */
  private letInFirst(b: number): boolean {
    return this.waiting[this.junctions.node[b]!]!.some(
      (j) => this.agentNext[j] === b && this.waitedLong(j, b),
    );
  }

  /**
   * Whether car `i`, bound for connector `c`, holds back for one that has
   * waited long to cross its path: if it can still stop, judged
   * as for an amber light, and the other has room to go.
   */
  private letsIn(i: number, c: number, toLine: number): boolean {
    const v = this.agentV[i]!;
    if (toLine < (v * v) / (2 * this.idm.comfortDecel)) return false;
    for (const j of this.waiting[this.junctions.node[c]!]!) {
      const b = this.agentNext[j]!;
      if (j === i || !this.conflict(c, b)) continue;
      if (!this.waitedLong(j, b) || !this.roomAfter(j, b)) continue;
      this.heldWhy = Held.crossTraffic;
      this.heldBy = this.agentId[j]!;
      return true;
    }
    return false;
  }

  /** Whether a car must come to a full stop before entering connector `c`. */
  private mustStop(c: number): boolean {
    const J = this.junctions;
    switch (J.control[c]) {
      case Control.stop:
        return !J.priority[c];
      case Control.allWayStop:
        return true;
      case Control.signal:
        // Right on red, after a full stop (Ontario's default; decided 2026-10-29).
        return this.laneSignal[c] === LaneSignal.red && J.right[c] === 1;
      default:
        return false;
    }
  }

  /** Whether the front car `i`, `toLine` metres from the stop line, may enter connector `c`. */
  private mayEnter(i: number, c: number, toLine: number): boolean {
    const J = this.junctions;
    const control = J.control[c]!;
    this.agentRunning[i] = 0;
    // Diagnostics only: what stops the car, and who (see `Held`).
    this.heldWhy = Held.redLight;
    this.heldBy = -1;
    this.heldMoving = 0;
    if (control === Control.signal) {
      const light = this.laneSignal[c]!;
      // A red-light runner that takes its chance doesn't look (decision 2).
      if (light !== LaneSignal.green && this.runsLight(i, c, light)) {
        this.agentRunning[i] = RUNS_LIGHT;
        return true;
      }
      if (light === LaneSignal.amber) {
        // Stop if that's comfortable, unless finishing a left turn.
        const v = this.agentV[i]!;
        const stopping = (v * v) / (2 * this.idm.comfortDecel);
        if (toLine > stopping && !this.finishingLeft(i, c, toLine)) return false;
      } else if (light === LaneSignal.red) {
        // Right on red after a full stop; a left turn may finish in its phase's all-red.
        // Where the rules ban it, the car stops as usual but waits for green.
        const rightOnRed = this.rightOnRed && J.right[c] === 1 && this.agentStoppedAt[i]! >= 0;
        if (!rightOnRed && !this.finishingLeft(i, c, toLine)) return false;
      }
    } else if (this.mustStop(c) && this.agentStoppedAt[i]! < 0) {
      // A red-light runner that takes its chance rolls through without stopping or looking.
      this.heldWhy = Held.stopSign;
      if (!this.rollsThrough(i, c)) return false;
      this.agentRunning[i] = ROLLS_STOP;
      return true;
    }
    // With no signs it waits for the car on the right; a left turn, for traffic
    // coming the other way; anything else is cross traffic.
    const leftTurn = J.rank[c] === 2 && control !== Control.none && control !== Control.roundabout;
    const letIn = this.waitedLong(i, c);
    const goesFirst = control === Control.none || (control === Control.stop && J.priority[c] === 1);
    if (goesFirst && !letIn && this.letsIn(i, c, toLine)) return false;
    const conflicts = J.conflicts[c]!;
    for (let k = 0; k < conflicts.length; k++) {
      const b = conflicts[k]!;
      this.heldWhy =
        control === Control.none
          ? Held.carOnRight
          : leftTurn && J.dirX[b]! * J.dirX[c]! + J.dirY[b]! * J.dirY[c]! < ONCOMING_DOT
            ? Held.oncoming
            : Held.crossTraffic;
      if (this.crossing(b, J.conflictTheirsOut[c]![k]!)) return false;
      // Give way to traffic with right of way, and to a car still clearing a late
      // amber: it committed before this car's light turned green.
      const yields = this.hasPriority(b, c);
      const stopsForLight =
        J.control[b] === Control.signal && this.laneSignal[b] !== LaneSignal.green;
      const clear = this.timeToClear(i, c, toLine, J.conflictMineOut[c]![k]!);
      const seconds = Math.max(CRITICAL_GAP_S, clear + GAP_MARGIN_S);
      // Traffic facing amber or red counts only if it can no longer stop: so a
      // left turn waiting at the line goes once oncoming cars are stopping
      // (decided 2026-11-05), rather than waiting for a gap that never comes.
      // With right of way, still don't drive into a car already committed to
      // crossing this path: a committed car doesn't look again. Probes found a
      // permissive left that committed while oncoming traffic was a junction
      // away, and a leading left arrow handing over to the oncoming green.
      // A car let in after a long wait looks for the same: whoever can still stop
      // holds back for it, unless it has right of way and has waited long too.
      const makesRoom = letIn ? !yields || !this.letInFirst(b) : !yields && stopsForLight;
      const mode = makesRoom ? 'unstoppable' : yields ? 'any' : 'committed';
      if (this.arrivingSoon(b, J.conflictTheirsIn[c]![k]!, seconds, mode)) return false;
    }
    this.heldBy = -1;
    this.heldWhy = this.mustStop(c) ? Held.turn : Held.carOnRight;
    const first = letIn && control === Control.none ? this.waitedLongest(i, c) : this.myTurn(i, c);
    if (!first) return false;
    this.heldWhy = Held.noRoom;
    if (control !== Control.roundabout && !this.roomAfter(i, c)) {
      if (!this.impatient(i)) return false;
      // A blocker driving into a junction it can't clear has shown itself (C13).
      if (this.agentChaos[i] === ChaosType.blocker) this.agentSpotted[i] = 1;
    }
    this.heldWhy = Held.none;
    return true;
  }

  /**
   * Whether a car on connector `b` hasn't yet cleared `at` metres along it
   * (the far end of the stretch it shares with another path).
   */
  private crossing(b: number, at: number): boolean {
    const bucket = this.buckets[b]!;
    for (let k = 0; k < bucket.length; k++) {
      const j = bucket[k]!;
      if (this.agentS[j]! - this.agentLength[j]! < at + CLEARANCE_M) {
        this.heldBy = this.agentId[j]!;
        this.heldMoving = this.agentV[j]! >= QUEUE_SPEED ? 1 : 0;
        return true;
      }
    }
    return false;
  }

  /** Whether traffic on connector `b` goes before traffic on `c` where their paths meet. */
  private hasPriority(b: number, c: number): boolean {
    const J = this.junctions;
    switch (J.control[c]) {
      case Control.signal: {
        if (this.laneSignal[b] === LaneSignal.red) return false;
        // Turning right on red gives way to everything moving; otherwise turns give way to
        // through traffic, and left turns to right turns.
        if (this.laneSignal[c] === LaneSignal.red) return true;
        return J.rank[b]! < J.rank[c]!;
      }
      case Control.stop:
        if (J.priority[b] !== J.priority[c]) return J.priority[b] === 1;
        return J.priority[c] === 1 && J.rank[b]! < J.rank[c]!;
      case Control.roundabout:
        // Entering cars give way to the ring.
        return J.ring[b] === 1 && J.ring[c] === 2;
      default:
        return false;
    }
  }

  /**
   * Seconds car `i`, `toLine` metres from the stop line, needs to get its
   * whole length (and CLEARANCE_M) past the point `mine` metres along
   * connector `c`: accelerating as hard as it can up to the connector's limit,
   * or, already faster than that, slowing to it by the line (slowForLimit)
   * and crossing at it.
   */
  private timeToClear(i: number, c: number, toLine: number, mine: number): number {
    const approach = toLine + STOP_LINE_BUFFER_M;
    const across = mine + this.agentLength[i]! + CLEARANCE_M;
    const limit = Math.max(this.laneSpeed[c]! * this.agentDesired[i]!, GAP_SPEED_FLOOR);
    const v = this.agentV[i]!;
    if (v > limit) return (2 * approach) / (v + limit) + across / limit;
    return this.secondsToCover(i, approach + across, limit);
  }

  /**
   * Seconds car `i` needs to cover `distance` metres from its speed now,
   * accelerating as hard as it can up to `limit` (+ − × ÷ and sqrt only).
   */
  private secondsToCover(i: number, distance: number, limit: number): number {
    const a = this.idm.maxAccel;
    const v = this.agentV[i]!;
    const top = Math.max(v, limit, GAP_SPEED_FLOOR);
    const speedingUp = (top * top - v * v) / (2 * a);
    if (distance <= speedingUp) return (Math.sqrt(v * v + 2 * a * distance) - v) / a;
    return (top - v) / a + (distance - speedingUp) / top;
  }

  /**
   * Whether a car about to enter connector `b` could reach `at` metres along
   * it within `seconds`, pulling away as hard as it can if it is slow or
   * stopped. A car queued behind a stopped car that is going elsewhere can't:
   * it moves only once that one has gone. (Otherwise two opposing left turns
   * would each wait for the through car stuck behind the other.) Which cars
   * count: `any`, every car heading for `b`; `unstoppable`, for traffic facing
   * amber or red, only one that can no longer stop: committed to going, or too
   * close to stop comfortably before the line; `committed`, for traffic that
   * gives way to this car, only one already committed to going.
   */
  private arrivingSoon(
    b: number,
    at: number,
    seconds: number,
    mode: 'any' | 'unstoppable' | 'committed' = 'any',
  ): boolean {
    const committedOnly = mode !== 'any';
    const predecessors = this.junctions.predecessors[b]!;
    const exit = this.laneSuccessors[b]![0] ?? -1;
    for (let p = 0; p < predecessors.length; p++) {
      const lane = predecessors[p]!;
      const bucket = this.buckets[lane]!;
      let upstream = true;
      for (let k = 0; k < bucket.length; k++) {
        const j = bucket[k]!;
        if (this.agentNext[j] !== b) {
          if (this.agentV[j]! < STOPPED_SPEED) {
            upstream = false;
            break;
          }
          continue;
        }
        upstream = false;
        // Only the front car on a lane commits; the rest of its queue can still stop.
        if (committedOnly && !this.committedBefore[j]) {
          if (mode === 'committed') break;
          const v = this.agentV[j]!;
          if (this.toStopLine(j) >= (v * v) / (2 * this.idm.comfortDecel)) break;
        }
        const distance = this.laneLength[lane]! - this.agentS[j]! + at;
        const limit = this.laneSpeed[lane]! * this.agentDesired[j]!;
        if (this.secondsToCover(j, distance, limit) < seconds) {
          this.heldBy = this.agentId[j]!;
          this.heldMoving = this.agentV[j]! >= QUEUE_SPEED ? 1 : 0;
          return true;
        }
        // The first car heading for `b` is the closest; the rest arrive later.
        break;
      }
      // No car on the approach is heading for `b`: on a short road, one may be
      // coming from the junction before it. (Traffic facing amber or red that
      // far back can still stop.)
      if (upstream && !committedOnly && exit >= 0) {
        if (this.arrivingFrom(lane, lane, b, this.laneLength[lane]! + at, seconds, 0)) return true;
      }
    }
    return false;
  }

  /**
   * Whether a car on the lanes and connectors feeding `lane`, `distance`
   * metres from the conflict point on connector `b` (which leaves approach
   * lane `approach`), may go on through `b`, will arrive on an approach too
   * short to stop on, and could get there within `seconds`.
   * The junction checks once looked back one lane; on a road split short by
   * the editor, oncoming traffic was still on the junction before it when a
   * turn decided, then arrived too close to stop, and they collided.
   */
  private arrivingFrom(
    lane: number,
    approach: number,
    b: number,
    distance: number,
    seconds: number,
    depth: number,
  ): boolean {
    if (depth >= LOOKBACK_LANES || distance > seconds * LOOKBACK_SPEED) return false;
    const feeders = this.junctions.predecessors[lane]!;
    for (let p = 0; p < feeders.length; p++) {
      const prev = feeders[p]!;
      const bucket = this.buckets[prev]!;
      let found = false;
      for (let k = 0; k < bucket.length; k++) {
        const j = bucket[k]!;
        if (!this.mayTake(j, approach, b, prev)) continue;
        found = true;
        // A car decides about a junction once on its approach. If the approach
        // gives it room to stop comfortably, even at the limit it may speed up
        // to, it can wait there for one crossing in front of it (see
        // `crossing`), as on any ordinary road. Only a car coming onto an
        // approach too short to stop on counts: it arrives committed.
        const top = Math.max(this.agentV[j]!, this.laneSpeed[approach]! * this.agentDesired[j]!);
        const room = this.laneLength[approach]! - STOP_LINE_BUFFER_M;
        if (room >= (top * top) / (2 * this.idm.comfortDecel)) break;
        const total = distance + this.laneLength[prev]! - this.agentS[j]!;
        // Timed at the approach's limit too: a car slow through a turn onto the
        // short road speeds up once on it.
        const fastest = Math.max(this.laneSpeed[prev]!, this.laneSpeed[approach]!);
        const limit = fastest * this.agentDesired[j]!;
        if (this.secondsToCover(j, total, limit) < seconds) {
          this.heldBy = this.agentId[j]!;
          this.heldMoving = this.agentV[j]! >= QUEUE_SPEED ? 1 : 0;
          return true;
        }
        break;
      }
      if (found) continue;
      const further = distance + this.laneLength[prev]!;
      if (this.arrivingFrom(prev, approach, b, further, seconds, depth + 1)) return true;
    }
    return false;
  }

  /**
   * Whether car `j`, on lane or connector `on` upstream of approach lane
   * `approach`, may go on through connector `b`: its route runs that way, or
   * it has none. A car about to land on the approach lane itself counts too
   * if its route turns where that lane can't (on a short road it may not get
   * across in time, and then goes on through), or if it has left its route (a
   * missed turn: it plans again there and may go any way). Both were seen on
   * the editor's short roads.
   */
  private mayTake(j: number, approach: number, b: number, on: number): boolean {
    if (this.agentDest[j]! < 0) return true;
    const after = (c: number) => this.laneSuccessors[c]![0] ?? -1;
    const exitGroup = (c: number) => this.groups.group[after(c)] ?? -1;
    const ahead = this.agentNext[j]!;
    const landing = this.laneIsConnector[on] ? after(on) : ahead >= 0 ? after(ahead) : -1;
    const path = this.agentPath[j]!;
    const k = path.indexOf(this.groups.group[approach]!, this.agentStep[j]!);
    if (k < 0) return landing === approach;
    // Its trip ends on the approach road, before the junction.
    if (k + 1 >= path.length) return false;
    const next = path[k + 1]!;
    if (next === exitGroup(b)) return true;
    return (
      landing === approach && !this.laneSuccessors[approach]!.some((c) => exitGroup(c) === next)
    );
  }

  /**
   * Turn order between cars whose paths meet and where neither has right of
   * way: at stops, the order they stopped in (first to stop goes first, as
   * the MTO handbook says); everywhere else, the order they will reach the
   * line. Every waiting car of the same kind at the junction is grouped by
   * that time (a group runs from its first car for STOP_TOGETHER_TICKS at
   * stops, TOGETHER_TICKS otherwise), so all of them see the same order:
   * earlier groups go first, and within a group cars give way to the car on
   * their right (Ontario's Highway Traffic Act). Where those give-ways run in
   * a circle, the car on the lowest-numbered lane in it goes first. Cars whose
   * paths don't meet go together.
   */
  private myTurn(i: number, c: number): boolean {
    const J = this.junctions;
    const byStop = this.mustStop(c);
    const window = byStop ? STOP_TOGETHER_TICKS : TOGETHER_TICKS;
    const order = (j: number): number => {
      if (byStop) return this.agentStoppedAt[j]!;
      const ticks = (this.toStopLine(j) / Math.max(this.agentV[j]!, GAP_SPEED_FLOOR)) * SIM_TICK_HZ;
      return this.tick + Math.round(ticks);
    };
    if (order(i) < 0) return false;
    // Rivals: paths meet and neither has right of way (that is hasPriority's job).
    const meets = (a: number, b: number): boolean => {
      const ca = this.agentNext[a]!;
      const cb = this.agentNext[b]!;
      return this.conflict(ca, cb) && !this.hasPriority(ca, cb) && !this.hasPriority(cb, ca);
    };
    const waiting = this.waiting[J.node[c]!]!;
    if (!waiting.some((j) => j !== i && meets(i, j))) return true;
    // A rival already committed (it can no longer stop) keeps its turn, even if
    // the order has shifted since, as it slows for a turn or this car speeds up.
    if (waiting.some((j) => j !== i && meets(i, j) && this.committedBefore[j])) return false;
    // Cars that may go now and are timed the same way as this one.
    const eligible = (j: number): boolean => {
      const cj = this.agentNext[j]!;
      if (this.mustStop(cj) !== byStop) return false;
      if (byStop) return true;
      if (J.control[cj] !== Control.signal || this.laneSignal[cj] !== LaneSignal.red) return true;
      // Opposing left turns finishing in the same all-red still take turns.
      return this.finishingLeft(j, cj, this.toStopLine(j));
    };
    const queue = waiting
      .filter(eligible)
      .map((j) => ({ j, when: order(j) }))
      .filter(({ when }) => when >= 0)
      .sort((a, b) => a.when - b.when || this.agentLane[a.j]! - this.agentLane[b.j]!);
    const group = new Map<number, number>();
    let index = 0;
    let start = queue[0]?.when ?? 0;
    for (const { j, when } of queue) {
      if (when - start > window) {
        index++;
        start = when;
      }
      group.set(j, index);
    }
    const mineGroup = group.get(i)!;
    if (queue.some(({ j }) => j !== i && group.get(j)! < mineGroup && meets(i, j))) return false;

    const peers = queue.filter(({ j }) => group.get(j) === mineGroup).map(({ j }) => j);
    const yieldsTo = (a: number): number[] =>
      peers.filter((b) => b !== a && meets(a, b) && this.givesWay(a, b));
    if (yieldsTo(i).length === 0) return true;
    const inCircle = (a: number): boolean => {
      const seen = new Set<number>();
      const stack = yieldsTo(a);
      while (stack.length > 0) {
        const b = stack.pop()!;
        if (b === a) return true;
        if (seen.has(b)) continue;
        seen.add(b);
        stack.push(...yieldsTo(b));
      }
      return false;
    };
    if (!inCircle(i)) return false;
    return peers.filter(inCircle).every((j) => this.agentLane[i]! <= this.agentLane[j]!);
  }

  private conflict(a: number, b: number): boolean {
    return this.junctions.conflicts[a]!.includes(b);
  }

  /**
   * Between two cars arriving together whose paths meet: whether `a` gives
   * way to `b`. To a car on its right (HTA); otherwise, as at signals, a turn
   * gives way to traffic going straight and a left turn to a right turn (HTA
   * s. 141: a left turn yields to oncoming traffic at every junction); the
   * same movements go lowest lane first.
   */
  private givesWay(a: number, b: number): boolean {
    const ca = this.agentNext[a]!;
    const cb = this.agentNext[b]!;
    if (this.onRight(ca, cb)) return true;
    if (this.onRight(cb, ca)) return false;
    const J = this.junctions;
    if (J.rank[ca] !== J.rank[cb]) return J.rank[ca]! > J.rank[cb]!;
    return this.agentLane[a]! > this.agentLane[b]!;
  }

  /** Whether traffic starting connector `b` comes from the right of traffic starting `a`. */
  private onRight(a: number, b: number): boolean {
    const J = this.junctions;
    return J.dirX[a]! * J.dirY[b]! - J.dirY[a]! * J.dirX[b]! < -SIDE_SINE;
  }

  /**
   * Whether there is room for car `i` past connector `c`, behind the cars
   * already in it: most drivers don't block the junction (decided 2026-10-29).
   */
  private roomAfter(i: number, c: number): boolean {
    const exit = this.laneSuccessors[c]![0];
    if (exit === undefined) return true;
    const need = this.agentLength[i]! + ROOM_MARGIN_M;
    // A lane too short to ever hold the car can't be waited for.
    if (this.laneLength[exit]! < need) return true;
    const queue = this.buckets[exit]!;
    let room = this.laneLength[exit]!;
    if (queue.length > 0) {
      const last = queue[queue.length - 1]!;
      // Moving traffic makes its own room.
      if (this.agentV[last]! > GAP_SPEED_FLOOR) return true;
      room = this.agentS[last]! - this.agentLength[last]!;
    }
    const inside = this.buckets[c]!;
    for (let k = 0; k < inside.length; k++) room -= this.agentLength[inside[k]!]! + ROOM_MARGIN_M;
    return room >= need;
  }

  /** Enters a junction without room past it: about 1 in 10 drivers, and every blocker (A16). */
  private impatient(i: number): boolean {
    return isImpatient(this.agentKey[i]!) || this.agentChaos[i] === ChaosType.blocker;
  }

  /**
   * Lane changes (A9), after MOBIL, for cars on roads with lanes side by side.
   * A car whose lane doesn't lead where it is going moves toward one that does
   * once within MANDATORY_ZONE_M of the line. Otherwise, every
   * CHANGE_EVERY_TICKS, it moves over by choice when that gains it more than
   * the threshold, counting what it costs the cars behind it at POLITENESS.
   * Either way it signals for SIGNAL_TICKS, then glides across over
   * GLIDE_TICKS, but only if the gaps are still safe. Cars are visited in lane
   * and bucket order, and each move updates the buckets, so later decisions
   * see it. Returns whether any car moved lane.
   */
  private updateLaneChanges(): boolean {
    this.agentYieldTo.fill(-1);
    let moved = false;
    for (let lane = 0; lane < this.laneCount; lane++) {
      if (!this.laneBeside[lane]) continue;
      const bucket = this.buckets[lane]!;
      for (let k = 0; k < bucket.length; k++) {
        const i = bucket[k]!;
        // Also skips a car that moved into this lane earlier in the loop.
        if (this.agentGlideLeft[i]! > 0 || this.standing(i)) continue;
        if (this.decideChange(i, lane)) {
          moved = true;
          k--;
        }
      }
    }
    return moved;
  }

  /** One car's lane-change step; true when it started gliding out of `lane`. */
  private decideChange(i: number, lane: number): boolean {
    const G = this.groups;
    const v = this.agentV[i]!;
    const toLine = this.toStopLine(i);
    const target = this.agentTarget[i]!;
    const fits = target < 0 || G.toward[lane]!.has(target);
    if (!fits && toLine < GIVE_UP_M) {
      // No gap in time: it stays in this lane and takes a turn the lane allows.
      // Diagnostics only (A27): if the lane it was signalling for had no room
      // for one more car, that lane overflowed, and this car missed its turn.
      const wanted = this.agentChangeTo[i]!;
      if (
        wanted >= 0 &&
        (this.laneQueued[wanted]! + 1) * (CAR_LENGTH_M + this.idm.minGap) > this.laneLength[wanted]!
      ) {
        this.diagOverflow[wanted * CONGESTION_SLOTS + this.diagSlot]!++;
      }
      this.cancelChange(i);
      this.agentTarget[i] = this.agentNext[i]! < 0 ? -1 : this.targetVia(this.agentNext[i]!);
      return false;
    }
    // Not while still entering the lane, or once committed to the junction.
    if (this.agentS[i]! < this.agentLength[i]! || this.agentCommitted[i]) {
      this.cancelChange(i);
      return false;
    }
    const mustMove = !fits && toLine < MANDATORY_ZONE_M;
    const canFinish = toLine - v * GLIDE_TICKS * DT >= GLIDE_CLEAR_M;

    const signalled = this.agentChangeTo[i]!;
    if (signalled >= 0) {
      const to = this.besideLane(i, lane, G.order[signalled]! < G.order[lane]! ? -1 : 1);
      if (to !== signalled) {
        this.cancelChange(i);
        return false;
      }
      if (mustMove) this.askRoom(i, to);
      if (++this.agentChangeAge[i]! < SIGNAL_TICKS) return false;
      // A car that must merge may ask harder braking of the car behind, never of itself.
      const behindBrake = mustMove ? this.urgentBrake(toLine) : this.choiceBrake(i);
      const go =
        canFinish &&
        this.safeChange(i, to, behindBrake) &&
        (mustMove || this.changeGain(i, lane, to) > this.changeThreshold(i, lane, to));
      if (go) {
        this.startGlide(i, lane, to);
        return true;
      }
      // A car that must move keeps signalling; one moving by choice thinks again later.
      if (!mustMove) this.cancelChange(i);
      return false;
    }

    if (this.tick < this.agentCalmUntil[i]!) return false;
    if (mustMove) {
      const side = this.sideToward(lane, target);
      const to = side === 0 ? -1 : this.besideLane(i, lane, side);
      if (to >= 0) {
        this.agentChangeTo[i] = to;
        this.askRoom(i, to);
      }
      return false;
    }
    if ((this.tick + this.agentKey[i]!) % CHANGE_EVERY_TICKS !== 0) return false;
    if (toLine < DISCRETIONARY_CLEAR_M || !canFinish) return false;
    let best = -1;
    let bestGain = 0;
    // Right first, so a tie keeps right.
    for (const side of [1, -1]) {
      const to = this.besideLane(i, lane, side);
      if (to < 0) continue;
      // Near the junction, never leave a lane that leads where the car is going.
      if (target >= 0 && toLine < MANDATORY_ZONE_M && !G.toward[to]!.has(target)) continue;
      if (!this.safeChange(i, to, this.choiceBrake(i))) continue;
      const gain = this.changeGain(i, lane, to) - this.changeThreshold(i, lane, to);
      if (gain > bestGain) {
        best = to;
        bestGain = gain;
      }
    }
    if (best >= 0) {
      this.agentChangeTo[i] = best;
      this.besideLane(i, lane, G.order[best]! < G.order[lane]! ? -1 : 1);
    }
    return false;
  }

  private cancelChange(i: number): void {
    this.agentChangeTo[i] = -1;
    this.agentChangeAge[i] = 0;
  }

  /** The braking a car that must merge accepts from the car behind: more as the line nears. */
  private urgentBrake(toLine: number): number {
    const comfort = this.idm.comfortDecel;
    if (toLine >= URGENT_M) return comfort;
    const share = Math.max(0, (URGENT_M - toLine) / (URGENT_M - GIVE_UP_M));
    return comfort + (URGENT_BRAKE - comfort) * Math.min(1, share);
  }

  /** The threshold MOBIL's gain must beat to move from lane `from` to `to`. */
  /** Car `i`'s threshold: a lane weaver's is lower than anyone's, either way (A16). */
  private changeThreshold(i: number, from: number, to: number): number {
    const eager = this.agentChaos[i] === ChaosType.laneWeaver ? WEAVER_EAGERNESS : 0;
    return this.threshold(from, to) - eager;
  }

  /** The braking a change by choice may ask of the car behind: more for a lane weaver (A16). */
  private choiceBrake(i: number): number {
    return this.agentChaos[i] === ChaosType.laneWeaver
      ? WEAVER_BEHIND_BRAKE
      : this.idm.comfortDecel;
  }

  private threshold(from: number, to: number): number {
    const right = this.groups.order[to]! > this.groups.order[from]!;
    return right ? CHANGE_THRESHOLD - KEEP_RIGHT_BIAS : CHANGE_THRESHOLD + KEEP_RIGHT_BIAS;
  }

  /**
   * The lane beside car `i` on `side` of `lane` (-1 left, 1 right), or -1, and
   * where along it the car would be, in agentChangeS. A turn bay is beside a
   * car only once the whole car is alongside it.
   */
  private besideLane(i: number, lane: number, side: number): number {
    const G = this.groups;
    const members = G.lanes[G.group[lane]!]!;
    this.locate(lane, this.agentS[i]!);
    const x = this.px;
    const y = this.py;
    for (let k = G.order[lane]! + side; k >= 0 && k < members.length; k += side) {
      const to = members[k]!;
      const p = project(this.lanePaths[to]!, x, y, this.projection);
      const reach = BESIDE_WIDTHS * Math.max(this.laneWidth[to]!, this.laneWidth[lane]!);
      // A bay that hasn't begun yet takes no room, so look past it.
      if (p.d2 > reach * reach || p.s < this.agentLength[i]! || p.s >= this.laneLength[to]!) {
        continue;
      }
      this.agentChangeS[i] = p.s;
      return to;
    }
    return -1;
  }

  /** Which way (-1 left, 1 right, 0 none) the nearest lane leading to `target` lies; right wins a tie. */
  private sideToward(lane: number, target: number): number {
    const G = this.groups;
    const members = G.lanes[G.group[lane]!]!;
    const k = G.order[lane]!;
    for (let d = 1; d < members.length; d++) {
      if (k + d < members.length && G.toward[members[k + d]!]!.has(target)) return 1;
      if (k - d >= 0 && G.toward[members[k - d]!]!.has(target)) return -1;
    }
    return 0;
  }

  /**
   * The nearest cars ahead of and behind position `at` on `lane`, other than
   * `self`, counting cars gliding out of it and, with none behind on the lane,
   * the car about to come onto it through the junction before it: sets
   * ahead/aheadS and behind/behindS (front bumpers measured along `lane`,
   * negative back through the junction), -1 for none.
   */
  private neighbours(lane: number, at: number, self: number): void {
    this.ahead = -1;
    this.behind = -1;
    const bucket = this.buckets[lane]!;
    for (let k = 0; k < bucket.length; k++) {
      const j = bucket[k]!;
      if (j === self) continue;
      const s = this.agentS[j]!;
      if (s > at) {
        this.ahead = j;
        this.aheadS = s;
      } else {
        this.behind = j;
        this.behindS = s;
        break;
      }
    }
    const ghosts = this.ghosts[lane]!;
    for (let k = 0; k < ghosts.length; k++) {
      const j = ghosts[k]!;
      if (j === self) continue;
      const s = this.agentS[j]! + this.agentGlideDelta[j]!;
      if (s > at) {
        if (this.ahead < 0 || s < this.aheadS) {
          this.ahead = j;
          this.aheadS = s;
        }
      } else if (this.behind < 0 || s > this.behindS) {
        this.behind = j;
        this.behindS = s;
      }
    }
    if (this.behind >= 0) return;
    // Through the junction: the front car on each connector into the lane, or
    // on an empty one, the front car on a lane before it that is heading for it.
    const feeders = this.laneFeeders[lane]!;
    for (let k = 0; k < feeders.length; k++) {
      const f = feeders[k]!;
      let j = this.buckets[f]![0];
      let s = j === undefined ? 0 : this.agentS[j]! - this.laneLength[f]!;
      const before = this.junctions.predecessors[f]!;
      for (let m = 0; j === undefined && m < before.length; m++) {
        const front = this.buckets[before[m]!]![0];
        if (front === undefined || this.agentNext[front] !== f) continue;
        j = front;
        s = this.agentS[j]! - this.laneLength[before[m]!]! - this.laneLength[f]!;
      }
      if (j === undefined || j === self) continue;
      if (this.behind < 0 || s > this.behindS) {
        this.behind = j;
        this.behindS = s;
      }
    }
  }

  /** Car `f`'s IDM acceleration on `lane` behind car `lead` (-1 for open road) `gap` metres ahead. */
  private followAcc(f: number, lane: number, lead: number, gap: number): number {
    const v = this.agentV[f]!;
    const desired = this.laneSpeed[lane]! * this.agentDesired[f]!;
    if (lead < 0) return idmAcceleration(v, desired, Number.POSITIVE_INFINITY, 0, this.idm);
    return idmAcceleration(v, desired, gap, v - this.agentV[lead]!, this.idm);
  }

  /**
   * MOBIL's safety test for car `i` moving into lane `to` at agentChangeS:
   * room ahead and behind, the car itself braking no harder than is
   * comfortable, and the car behind it there no harder than `behindBrake`.
   */
  private safeChange(i: number, to: number, behindBrake: number): boolean {
    const at = this.agentChangeS[i]!;
    this.neighbours(to, at, i);
    const lead = this.ahead;
    const gapAhead =
      lead < 0 ? Number.POSITIVE_INFINITY : this.aheadS - this.agentLength[lead]! - at;
    if (gapAhead < CHANGE_GAP_M) return false;
    if (this.followAcc(i, to, lead, gapAhead) < -this.idm.comfortDecel) return false;
    const back = this.behind;
    if (back < 0) return true;
    const gapBehind = at - this.agentLength[i]! - this.behindS;
    return gapBehind >= CHANGE_GAP_M && this.followAcc(back, to, i, gapBehind) >= -behindBrake;
  }

  /**
   * MOBIL's incentive for car `i` to move from `from` to `to`: its own gain in
   * acceleration plus POLITENESS × the gains of the cars behind it in both
   * lanes. It counts cars only, not signals or stop lines, so a queue at a
   * light weighs the same in either lane.
   */
  private changeGain(i: number, from: number, to: number): number {
    const s = this.agentS[i]!;
    const length = this.agentLength[i]!;
    this.neighbours(from, s, i);
    const lead = this.ahead;
    const leadRear = lead < 0 ? 0 : this.aheadS - this.agentLength[lead]!;
    const back = this.behind;
    const backS = this.behindS;
    const stay = this.followAcc(i, from, lead, leadRear - s);
    let others = 0;
    if (back >= 0) {
      others +=
        this.followAcc(back, from, lead, leadRear - backS) -
        this.followAcc(back, from, i, s - length - backS);
    }
    const at = this.agentChangeS[i]!;
    this.neighbours(to, at, i);
    const newLead = this.ahead;
    const newLeadRear = newLead < 0 ? 0 : this.aheadS - this.agentLength[newLead]!;
    const move = this.followAcc(i, to, newLead, newLeadRear - at);
    if (this.behind >= 0) {
      const newBack = this.behind;
      others +=
        this.followAcc(newBack, to, i, at - length - this.behindS) -
        this.followAcc(newBack, to, newLead, newLeadRear - this.behindS);
    }
    const politeness = this.agentChaos[i] === ChaosType.laneWeaver ? 0 : POLITENESS;
    return move - stay + politeness * others;
  }

  /** Car `i` has to merge into `to`: the car that would be behind it there eases off to make room. */
  private askRoom(i: number, to: number): void {
    const at = this.agentChangeS[i]!;
    this.neighbours(to, at, i);
    const back = this.behind;
    // Only a car wholly behind, in that lane rather than gliding out of it, can make room.
    if (back < 0 || this.agentLane[back] !== to) return;
    if (this.behindS > at - this.agentLength[i]!) return;
    const current = this.agentYieldTo[back]!;
    if (current < 0 || at < this.agentChangeS[current]!) this.agentYieldTo[back] = i;
  }

  /**
   * Car `i` moves into lane `to`, at agentChangeS. It counts as in both lanes
   * until the glide ends: the cars behind it in either lane keep their
   * distance. Its approach to the junction starts again from the new lane.
   */
  private startGlide(i: number, from: number, to: number): void {
    const at = this.agentChangeS[i]!;
    this.locate(from, this.agentS[i]!);
    const x = this.px;
    const y = this.py;
    this.locate(to, at);
    this.agentGlideX[i] = x - this.px;
    this.agentGlideY[i] = y - this.py;
    this.agentGlideDelta[i] = this.agentS[i]! - at;
    this.agentGlideFrom[i] = from;
    this.agentGlideLeft[i] = GLIDE_TICKS;
    // A lane weaver cutting across has shown itself (C13).
    if (this.agentChaos[i] === ChaosType.laneWeaver) this.agentSpotted[i] = 1;
    this.cancelChange(i);
    this.agentLane[i] = to;
    this.agentS[i] = at;
    this.agentNext[i] = this.nextToward(to, this.agentTarget[i]!);
    this.resetApproach(i);
    // Keep this tick's buckets current for the decisions still to come.
    const left = this.buckets[from]!;
    left.splice(left.indexOf(i), 1);
    const into = this.buckets[to]!;
    let k = 0;
    while (k < into.length && this.agentS[into[k]!]! >= at) k++;
    into.splice(k, 0, i);
    this.ghosts[from]!.push(i);
  }

  /** -1 when car `i` is indicating left, 1 right, 0 not: around lane changes, and before and during turns. */
  private indicator(i: number, lane: number): number {
    const G = this.groups;
    const to = this.agentChangeTo[i]!;
    if (to >= 0) return G.order[to]! < G.order[lane]! ? -1 : 1;
    const from = this.agentGlideFrom[i]!;
    if (from >= 0) return G.order[lane]! < G.order[from]! ? -1 : 1;
    let c = lane;
    if (!this.laneIsConnector[lane]) {
      c = this.agentNext[i]!;
      if (c < 0 || !this.laneIsConnector[c] || this.toStopLine(i) > INDICATE_TURN_M) return 0;
    }
    const J = this.junctions;
    if (J.control[c] === Control.roundabout) return 0;
    return J.rank[c] === 1 ? 1 : J.rank[c]! >= 2 ? -1 : 0;
  }

  /** Sets px, py to the point `at` metres along `lane`, and pdx, pdy to that segment's direction (not unit length). */
  private locate(lane: number, at: number): void {
    const xs = this.laneX[lane]!;
    const ys = this.laneY[lane]!;
    const cumulative = this.laneCumulative[lane]!;
    let k = 1;
    while (k < cumulative.length - 1 && cumulative[k]! < at) k++;
    const segment = cumulative[k]! - cumulative[k - 1]!;
    const t = segment > 0 ? Math.min(1, (at - cumulative[k - 1]!) / segment) : 0;
    this.pdx = xs[k]! - xs[k - 1]!;
    this.pdy = ys[k]! - ys[k - 1]!;
    this.px = xs[k - 1]! + this.pdx * t;
    this.py = ys[k - 1]! + this.pdy * t;
  }

  /** Agent `i`'s route from the road it is on: group ids ("r7/f"), ending at its destination; empty while it roams. */
  routeOf(i: number): string[] {
    if (this.agentDest[i]! < 0) return [];
    return Array.from(this.agentPath[i]!.subarray(this.agentStep[i]!), (g) => this.groups.ids[g]!);
  }

  /** The travel time routes use for `lane` at the last refresh, s. */
  laneTravelTimeS(lane: number): number {
    return this.laneTime[this.checkLane(lane)]!;
  }

  /** Car `i` has just driven onto a road: arrive, follow its route, or re-plan after a missed turn. */
  private enterRoad(i: number, lane: number): void {
    const step = this.agentStep[i]!;
    const onRoute =
      this.agentDest[i]! >= 0 && this.agentPath[i]![step + 1] === this.groups.group[lane];
    if (onRoute) this.agentStep[i] = step + 1;
    this.reroute(i, !onRoute);
  }

  /**
   * Route car `i`, on a road, toward its destination; on reaching that road it
   * arrives, and picks a new one first if it loops. `forced` takes the fastest
   * route outright (no route yet, a missed turn, a cut route, a new
   * destination); otherwise it switches only when that saves at least 20% and
   * 10 s (decided 2026-10-29). A car with nowhere it can reach roams: a seeded
   * choice at each junction.
   */
  private reroute(i: number, forced: boolean): void {
    // A responder on its way to a call heads for the scene's road (A19).
    if (this.agentWork[i] === Work.responding) {
      this.routeToScene(i, forced);
      return;
    }
    const lane = this.agentLane[i]!;
    const g = this.groups.group[lane]!;
    const driver = driverKey(this.seed, this.agentKey[i]!);
    const zone = this.agentDestZone[i]!;
    let best: Int32Array | null;
    let cost: number;
    if (zone >= 0) {
      // A trip (A11): to either side of its destination's road. With no way
      // there any more, the trip is cancelled and the car leaves the road.
      best = this.tripRoute(g, this.agentS[i]! / this.laneLength[lane]!, zone, driver);
      cost = this.tripCost;
      if (!best) {
        this.cancelled.push(i);
        this.agentTarget[i] = -1;
        return;
      }
      if (best.length === 1) {
        // On its destination's road, short of the access point: no junction to plan.
        this.agentPath[i] = best;
        this.agentStep[i] = 0;
        this.agentDest[i] = g;
        this.agentTarget[i] = -1;
        return;
      }
    } else {
      if (this.agentDest[i] === g) {
        this.routing.arrivals++;
        this.agentDest[i] = -1;
        forced = true;
      }
      const dest = this.agentDest[i]!;
      best = dest >= 0 ? this.finder.find(this.groups, this.route, g, dest, driver) : null;
      if (!best && this.agentLoops[i]) best = this.newDestination(i, g, driver);
      if (!best) {
        this.agentDest[i] = -1;
        this.agentPath[i] = NO_ROUTE;
        this.agentTarget[i] = this.chooseTarget(lane, () => this.pick(i));
        return;
      }
      cost = this.finder.cost;
    }
    const current = pathCost(
      this.groups,
      this.route,
      this.agentPath[i]!,
      this.agentStep[i]!,
      driver,
    );
    if (forced || worthSwitching(current, cost)) {
      if (forced) this.routing.replans++;
      else this.routing.switches++;
      this.agentPath[i] = best;
      this.agentStep[i] = 0;
      this.agentDest[i] = best.at(-1)!;
    }
    this.agentTarget[i] = this.agentPath[i]![this.agentStep[i]! + 1] ?? -1;
  }

  /** Driver `i`'s next place pick in [0, 1): like `chance`, its own and counted. */
  private pick(i: number): number {
    return this.pickFor(this.agentKey[i]!, this.agentPicks[i]!++);
  }

  /**
   * A seeded random destination car `i` can reach from group `from`, and the
   * route there; null after DESTINATION_TRIES misses. Each try takes the road
   * that scores highest with the driver, its pick count and the try (see
   * `pickByScore`). So a car's n-th destination doesn't depend on what other
   * cars did or when it arrived: a replay with edits keeps the same trips.
   * Where an edit changes the roads themselves, a pick moves only if a road
   * that joined or left the candidates wins or won it. An edit can do more
   * than that, though: it can cut a road off, so a try that used to succeed
   * now misses and the next try's road is taken instead.
   */
  private newDestination(i: number, from: number, driver: number): Int32Array | null {
    const pick = mix(mix(this.seed ^ PICK_SEED_SALT, this.agentKey[i]!), this.agentPicks[i]!++);
    const { key, rank } = this.route;
    for (let t = 0; t < DESTINATION_TRIES; t++) {
      const dest = pickByScore(mix(pick, t), this.destinations, key, rank);
      if (dest < 0 || dest === from) continue;
      const path = this.finder.find(this.groups, this.route, from, dest, driver);
      if (path) {
        this.agentDest[i] = dest;
        return path;
      }
    }
    return null;
  }

  /**
   * Measure every car's speed on its lane; every REFRESH_TICKS, turn the
   * speeds into travel times; and let each car, on its own tick of the cycle,
   * weigh a faster route while it is still well before its junction.
   */
  private updateRoutes(): void {
    for (let i = 0; i < this.agentCount; i++) {
      this.flowSum[this.agentLane[i]!]! += this.agentV[i]!;
      this.flowTicks[this.agentLane[i]!]!++;
    }
    const phase = this.tick % REFRESH_TICKS;
    if (phase === 0) {
      const slot = this.windowSlot;
      for (let lane = 0; lane < this.laneCount; lane++) {
        const ticks = this.flowTicks[lane]!;
        // Distance over time on the lane: its mean speed, waits at the line included.
        const speed = ticks > 0 ? this.flowSum[lane]! / ticks : this.laneSpeed[lane]!;
        this.laneFlow[lane]! += (speed - this.laneFlow[lane]!) * FLOW_SMOOTHING;
        this.windowSum[lane * CONGESTION_SLOTS + slot] = this.flowSum[lane]!;
        this.windowTicks[lane * CONGESTION_SLOTS + slot] = ticks;
        this.flowSum[lane] = 0;
        this.flowTicks[lane] = 0;
        this.congestionOf(lane);
      }
      this.windowSlot = (slot + 1) % CONGESTION_SLOTS;
      this.updateTimes();
      this.refreshDiagnostics();
    }
    for (let i = 0; i < this.agentCount; i++) {
      if (this.agentKey[i]! % REFRESH_TICKS !== phase || this.agentDest[i]! < 0) continue;
      const lane = this.agentLane[i]!;
      if (
        this.groups.group[lane]! < 0 ||
        this.agentCommitted[i] ||
        this.agentChangeTo[i]! >= 0 ||
        this.agentGlideLeft[i]! > 0 ||
        !this.farFromLine(i)
      ) {
        continue;
      }
      this.reroute(i, false);
      const next = this.nextToward(lane, this.agentTarget[i]!);
      if (next !== this.agentNext[i]) {
        this.agentNext[i] = next;
        this.resetApproach(i);
      }
    }
  }

  /**
   * Lane `lane`'s LaneCongestion byte (C4): its cars' average speed over the
   * window as a whole percentage of its limit, faster counting as 100; or
   * noTraffic when no car used it in that time.
   */
  private congestionOf(lane: number): void {
    let sum = 0;
    let ticks = 0;
    for (let k = lane * CONGESTION_SLOTS; k < (lane + 1) * CONGESTION_SLOTS; k++) {
      sum += this.windowSum[k]!;
      ticks += this.windowTicks[k]!;
    }
    const percent = Math.round((100 * sum) / Math.max(ticks, 1) / this.laneSpeed[lane]!);
    this.laneCongestion[lane] =
      ticks === 0 ? LaneCongestion.noTraffic : Math.min(LaneCongestion.freeFlow, percent);
  }

  /** Whether car `i` is still far enough before its junction to change the turn it makes there. */
  private farFromLine(i: number): boolean {
    const v = this.agentV[i]!;
    const approach = (v * v) / (2 * this.idm.comfortDecel) + DECISION_RANGE_M / 2;
    return this.toStopLine(i) >= Math.max(REPLAN_CLEAR_M, approach);
  }

  /** Lane travel times from the smoothed speeds, and the moves' costs from those. */
  private updateTimes(): void {
    for (let lane = 0; lane < this.laneCount; lane++) {
      this.laneTime[lane] = this.laneLength[lane]! / Math.max(this.laneFlow[lane]!, FLOW_FLOOR);
    }
    refreshCosts(this.route, this.laneTime);
  }

  /**
   * Where a roaming car on `lane` heads at the junction ahead: a seeded
   * choice among the groups it can reach from its road, by the driver's place
   * pick `roll` (asked for only when there is a choice). On a one-lane road
   * that is the same draw as picking one of its connectors.
   */
  private chooseTarget(lane: number, roll: () => number): number {
    const G = this.groups;
    const g = G.group[lane]!;
    const exits = g >= 0 ? G.exits[g]! : Int32Array.from(G.toward[lane]!.keys());
    if (exits.length === 0) return -1;
    if (exits.length === 1) return exits[0]!;
    return exits[Math.floor(roll() * exits.length)]!;
  }

  /** Whether a car on `lane` can still reach group `target` at the junction ahead, changing lanes if it must. */
  private leadsTo(lane: number, target: number): boolean {
    const g = this.groups.group[lane]!;
    return g >= 0 ? this.groups.exits[g]!.includes(target) : this.groups.toward[lane]!.has(target);
  }

  /** The group lane `next` takes a car to: itself for a road lane, else the first beyond the junction. */
  private targetVia(next: number): number {
    if (this.groups.group[next]! >= 0) return this.groups.group[next]!;
    const first = this.groups.toward[next]!.keys().next();
    return first.done ? -1 : first.value;
  }

  /** The group of road `roadId` that `lane` leads to at the junction ahead, or -1. */
  private exitOnto(lane: number, roadId: string): number {
    const G = this.groups;
    const g = G.group[lane]!;
    const exits = g >= 0 ? Array.from(G.exits[g]!) : [...G.toward[lane]!.keys()];
    return exits.find((exit) => this.roadOf[G.lanes[exit]![0]!] === roadId) ?? -1;
  }

  /**
   * The lane after `lane` toward group `target`. A lane that can't get there
   * (a missed turn) goes straight on where it can, else takes its first way out.
   */
  private nextToward(lane: number, target: number): number {
    const successors = this.laneSuccessors[lane]!;
    if (successors.length === 0) return -1;
    const via = target < 0 ? undefined : this.groups.toward[lane]!.get(target);
    if (via !== undefined) return via;
    for (let k = 0; k < successors.length; k++) {
      const c = successors[k]!;
      if (this.laneIsConnector[c] && this.junctions.rank[c] === 0) return c;
    }
    return successors[0]!;
  }

  /** Public accessors take lane indices from callers, so check them rather than assert. */
  private checkLane(lane: number): number {
    if (!Number.isInteger(lane) || lane < 0 || lane >= this.laneCount) {
      throw new RangeError(`No lane at index ${lane}`);
    }
    return lane;
  }
}
