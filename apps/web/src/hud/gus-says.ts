import type { HintPin } from '@gridlock/contracts';
import type { Incident } from '../editor/incident-log';

// When Gus speaks (M2 decisions: "Gus is the game's only voice"). He speaks
// about incidents as they begin, and once a run he points at the first
// jammed corner. He does not comment on ordinary jams as they come and go:
// pins do that. No words here: the first screen decides when he speaks, and
// his bubble, which loads with him, finds the words (GusBubble.tsx).

/** Something for Gus to say. `id` is what makes it one thing said once. */
export type GusLine =
  | { id: string; kind: 'incident'; incident: Incident }
  | { id: string; kind: 'firstMinute'; nodeId: string }
  | { id: string; kind: 'empty' };

/** His pointer at the first jammed corner is said once a run, under this id. */
export const FIRST_MINUTE = 'first-minute';

/**
 * On the blank lot, before anything is built, he says how to start
 * (04-screens.md › Empty): under this id, until the first road is built.
 */
export const EMPTY_LOT: GusLine = { id: 'empty-lot', kind: 'empty' };

/**
 * The next thing for Gus to say, or null if he has said it all: the newest
 * incident he has not spoken of; else, once a run, the first junction the
 * sim flags. `said` holds the ids of what he has said this run.
 */
export function gusLine(
  said: ReadonlySet<string>,
  incidents: readonly Incident[],
  pins: readonly HintPin[],
): GusLine | null {
  for (let i = incidents.length - 1; i >= 0; i--) {
    const incident = incidents[i]!;
    if (incident.events.length === 0) continue;
    const id = `incident-${incident.id}`;
    return said.has(id) ? firstMinute(said, pins) : { id, kind: 'incident', incident };
  }
  return firstMinute(said, pins);
}

function firstMinute(said: ReadonlySet<string>, pins: readonly HintPin[]): GusLine | null {
  const pin = pins[0];
  return pin && !said.has(FIRST_MINUTE)
    ? { id: FIRST_MINUTE, kind: 'firstMinute', nodeId: pin.nodeId }
    : null;
}

/**
 * What he has said once `line` is said: the line itself, and every incident
 * there is by then. He speaks of the newest; his badge and his list have the
 * rest, so he does not work back through them one bubble at a time.
 */
export function saidAfter(
  said: ReadonlySet<string>,
  line: GusLine,
  incidents: readonly Incident[],
): Set<string> {
  const next = new Set(said);
  next.add(line.id);
  if (line.kind === 'incident') {
    for (const incident of incidents) next.add(`incident-${incident.id}`);
  }
  return next;
}
