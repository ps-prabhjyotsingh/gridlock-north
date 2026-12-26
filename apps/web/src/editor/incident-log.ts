import type { IncidentEvent } from '@gridlock/contracts';

// The run's incidents as the sim reports them (C8): a near-miss, a crash, a
// breakdown, each call for help, each arrival, the all-clear. Events of one
// incident share an id; here they are kept together. No words in this file:
// the first screen keeps the log, and the list that loads with the map puts
// it into words (incidents.ts).

/** An event, with the game clock when it happened. */
export interface LoggedEvent {
  event: IncidentEvent;
  clockS: number;
}

/** One incident: its events, oldest first. */
export interface Incident {
  id: number;
  events: LoggedEvent[];
}

/** The frame that brought a batch of events, to tell each event's own time from its tick. */
export interface EventClock {
  /** The game clock and the tick of that frame. */
  clockS: number;
  tick: number;
  /** Game seconds per sim second. */
  clockScale: number;
  /** When the run starts on the game clock: events of the warm-up before it are not the player's. */
  startS?: number;
}

/** Sim seconds per tick (the fixed 10 Hz tick). */
const TICK_S = 0.1;

/** The most incidents the log keeps: a long Casual run's oldest go. */
export const MAX_INCIDENTS = 50;

/**
 * The run's incidents with new events added, oldest incident first. A new
 * list each time, so React sees the change; an event already in it (a frame
 * seen twice) is not added again. Each event's time comes from its own tick,
 * so a batch caught up in one frame keeps its events apart.
 */
export function logIncidents(
  log: readonly Incident[],
  events: readonly IncidentEvent[],
  clock: EventClock,
): Incident[] {
  if (events.length === 0) return log as Incident[];
  const next = log.map((incident) => ({ ...incident, events: [...incident.events] }));
  const byId = new Map(next.map((incident) => [incident.id, incident]));
  let added = false;
  for (const event of events) {
    const clockS = clock.clockS - (clock.tick - event.tick) * TICK_S * clock.clockScale;
    if (clock.startS !== undefined && clockS < clock.startS) continue;
    let incident = byId.get(event.incidentId);
    if (!incident) {
      incident = { id: event.incidentId, events: [] };
      byId.set(incident.id, incident);
      next.push(incident);
    }
    if (!incident.events.some((logged) => logged.event.id === event.id)) {
      incident.events.push({ event, clockS });
      added = true;
    }
  }
  if (!added) return log as Incident[];
  return next.length > MAX_INCIDENTS ? next.slice(-MAX_INCIDENTS) : next;
}

/**
 * Whether an incident is still going on: never a near-miss (it is over as it
 * happens); anything else (a crash, a breakdown, a call) until its all-clear.
 * Since tow trucks came (A19) every crash and breakdown ends with one: the
 * truck (or the road crew after it) clears it, or, where no truck can get
 * there, the sim takes the car away after 2 game minutes and says so.
 */
export function goingOn(incident: Incident): boolean {
  if (incident.events.some((logged) => logged.event.kind === 'cleared')) return false;
  const first = incident.events[0];
  return first !== undefined && first.event.kind !== 'near_miss';
}

/** How many incidents are going on: Gus looks alarmed while any are. */
export function incidentsGoingOn(log: readonly Incident[]): number {
  return log.filter((incident) => goingOn(incident)).length;
}

/** Incidents that began after the one with id `seenId` (the newest the player has seen in the list): Gus's badge. */
export function newIncidents(log: readonly Incident[], seenId: number): number {
  return log.filter((incident) => incident.id > seenId).length;
}
