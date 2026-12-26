import type { IncidentCause } from '@gridlock/contracts';

// Tow trucks and road crews (A19; decided 2026-11-18). A crash or a
// breakdown calls a tow truck from the nearest tow yard (a `depot` zone) that
// has one free, or, on a map with no yard, from the nearest map edge. It
// drives there like any other vehicle (no lights or siren on the way), stops
// behind the wreck, works there for about 2 game minutes with its lights on,
// then takes the wreck away and drives back. About one crash in three leaves
// debris: a road crew comes after the tow and closes one lane for about 5
// game minutes. Breakdowns never need a crew.

/** Tow trucks each yard has; a call when all are out waits for the first to come back (decision 32b). */
export const TOW_TRUCKS_PER_YARD = 2;
/** Road crews each yard has. Proposed with A19: the same as its tow trucks. */
export const CREWS_PER_YARD = 2;
/** Game seconds a tow truck works at the scene before the wreck is gone (decision 8). */
export const TOW_WORK_GAME_S = 120;
/** Game seconds a road crew works with its lane closed (decision 32c). */
export const CREW_WORK_GAME_S = 300;
/** Share of crashes that leave debris for a road crew (decision 32c). */
export const CREW_SHARE = 1 / 3;
/** Vehicle lengths, metres. */
export const TOW_TRUCK_LENGTH_M = 7.5;
export const ROAD_CREW_LENGTH_M = 7;
/** A responder stops this far behind the wreck, metres. */
export const SCENE_GAP_M = 2;
/**
 * A responder stopped within this many metres of its stopping point is on
 * scene; so is one stopped in the queue that ends at the wreck (the crew
 * walks the rest).
 */
export const ON_SCENE_RANGE_M = 15;
/** Cars a responder looks along a queue for its wreck. */
export const SCENE_QUEUE_CARS = 40;
/** A stopping point keeps at least this far from its lane's start, metres. */
export const SCENE_MIN_S_M = 1;
/** A responder this little past its stopping point (a share of the lane) still stops there. */
export const SCENE_PAST_SHARE = 0.02;
/** The gap its braking aims at never drops below this, metres (IDM needs a positive gap). */
export const SCENE_STOP_MIN_GAP_M = 0.1;
/** Lanes an event lists at most (C8). */
export const MAX_EVENT_LANES = 8;
/** Responders' driver keys start here (trip drivers are numbered from 0). */
export const RESPONDER_KEY_BASE = 0x40000000;
/** Mixed into the seed for the debris roll, apart from every other draw. */
export const CREW_SEED_SALT = 0x2545f491;

/** What a responder is doing (the agent column `agentWork`). */
export const Work = {
  none: 0,
  responding: 1,
  onScene: 2,
  returning: 3,
} as const;

export type ResponderKind = 'tow_truck' | 'road_crew';

/** One responder's call: where to go, what to do there, and how far it has got. */
export interface ResponderJob {
  /** The incident it is for (C8 `incidentId`). */
  incident: number;
  responder: ResponderKind;
  /** The incident's cause, repeated on the events this job emits. */
  cause: IncidentCause;
  /** Where to stop: this lane (a road lane), this far along it. */
  sceneLaneId: string;
  /** That lane's index in the current graph; -1 while an edit has it gone. */
  sceneLane: number;
  sceneS: number;
  /** Where that is on the map, and its road, for the job's events (kept if an edit takes the lane). */
  place: { x: number; y: number; roadId?: string };
  state: 'waiting' | 'responding' | 'onScene' | 'returning' | 'done';
  /** The yard it was sent from (a key of `Simulation.yardsOut`), once sent. */
  yard: string;
  /**
   * The responder's frame id, reserved when the call is made (its `call`
   * event names it), so every way the job ends can name it in a `cleared`
   * event, even if the truck never had to set off.
   */
  agentId: number;
  /** A truck with `agentId` has been on the road; sending another reserves a new id and calls again. */
  spawned: boolean;
  /** When the call for `agentId` was made: the response time counts from here, any wait for a free truck included. */
  calledTick: number;
  arrivedTick: number;
  /** The tick since which no yard has had a way to the scene; -1 while one has. */
  strandedSince: number;
  /** Tow jobs: a road crew follows once the wreck is gone. */
  crewAfter: boolean;
  /** Tow jobs: it is taking the wreck away. */
  towing: boolean;
  /** The lanes it blocks from its on-scene event on. */
  blocked: string[];
}

/** A yard's trucks and crews out at once. */
export interface YardOut {
  tow_truck: number;
  road_crew: number;
}

/** How many responders of a kind a yard has. */
export function fleetOf(kind: ResponderKind): number {
  return kind === 'tow_truck' ? TOW_TRUCKS_PER_YARD : CREWS_PER_YARD;
}

/** The key of the yard that stands in for the map edge on maps with no tow yard. */
export const EDGE_YARD = 'edge';
