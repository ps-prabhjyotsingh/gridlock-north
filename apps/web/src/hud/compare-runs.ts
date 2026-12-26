import type { Edit, JunctionDelaysEvent, RoadNetwork, RunKey } from '@gridlock/contracts';

// The result chip's comparison (03-components.md › Result chip; C12): trips
// through one junction, this run against the last run of the same rush, over
// the same clock window. Pure, so it is tested without a browser.

/** Fewer trips than this through the junction in either run: too few to compare. */
export const FEW_TRIPS = 8;
/** Mean times through within this many seconds of each other are "about the same". */
export const SAME_WITHIN_S = 5;

interface Totals {
  trips: number;
  throughS: number;
}

/** One run's per-minute trips through each junction, as the worker sent them. */
interface Tape {
  /** The run key of its first minute: two runs with the same one are the same layout. */
  startKey: string | null;
  /** By minute, by junction. */
  minutes: Map<number, Map<string, Totals>>;
  /** The last whole minute in, or -1 before the first. */
  last: number;
  /**
   * The last minute still on the layout the run started on (its key
   * unchanged), or -1: minutes after an edit in that run are not compared
   * (C12: figures are kept under their run keys).
   */
  sameUntil: number;
  /**
   * The map changed before its first whole minute came in. That minute's key
   * is already the edited layout's (the worker sends no key at the start), so
   * no minute of this run is on the layout it started on.
   */
  changedEarly: boolean;
}

export interface Comparison {
  /** The run before this one, frozen where it stopped; null before any. */
  previous: Tape | null;
  current: Tape;
  /** The junction the chip compares: the last one edited before this run began. */
  target: string | null;
  /** The last junction edited, the next run's target. */
  lastEdited: string | null;
  /** The latest edit of all touched a junction (so `lastEdited` is the latest edit). */
  latestTouched: boolean;
  /** An edit that touched a junction was applied during this run. */
  editedThisRun: boolean;
  /** That edit touched the target junction or a road into it. */
  targetChanged: boolean;
  /**
   * The edit to the target is still the latest one, so "Undo last edit"
   * undoes it: it was the last edit before this run, and none came since.
   */
  targetLatest: boolean;
}

const keyText = (key: RunKey): string => `${key.seed}:${key.editsHash}`;
const emptyTape = (): Tape => ({
  startKey: null,
  minutes: new Map(),
  last: -1,
  sameUntil: -1,
  changedEarly: false,
});

export function startComparison(): Comparison {
  return {
    previous: null,
    current: emptyTape(),
    target: null,
    lastEdited: null,
    latestTouched: false,
    editedThisRun: false,
    targetChanged: false,
    targetLatest: false,
  };
}

/**
 * A new run began (a rewind, "Try again"): the one before becomes the run to
 * compare with, if it got as far as a whole minute, and the last junction
 * edited becomes the one to compare.
 */
export function newRun(state: Comparison): Comparison {
  return {
    ...state,
    previous: state.current.last >= 0 ? state.current : state.previous,
    current: emptyTape(),
    target: state.lastEdited,
    editedThisRun: false,
    targetChanged: false,
    targetLatest: state.lastEdited !== null && state.latestTouched,
  };
}

/** A whole game minute's trips are in (C12). */
export function addMinute(state: Comparison, event: JunctionDelaysEvent): Comparison {
  const { current } = state;
  // Minutes come in order; one already counted (none should be) changes nothing.
  if (event.minute <= current.last) return state;
  const minutes = new Map(current.minutes);
  minutes.set(
    event.minute,
    new Map(
      event.junctions.map((j) => [j.nodeId, { trips: j.trips, throughS: j.throughS }] as const),
    ),
  );
  const key = keyText(event.run);
  const startKey = current.startKey ?? key;
  const same = !current.changedEarly && key === startKey && current.sameUntil === current.last;
  return {
    ...state,
    current: {
      ...current,
      startKey,
      minutes,
      last: event.minute,
      sameUntil: same ? event.minute : current.sameUntil,
    },
  };
}

/** Nodes where three or more roads meet. */
function junctionsOf(network: RoadNetwork): Set<string> {
  const count = new Map<string, number>();
  for (const road of network.roads)
    for (const id of [road.fromNodeId, road.toNodeId]) count.set(id, (count.get(id) ?? 0) + 1);
  return new Set([...count].flatMap(([id, n]) => (n >= 3 ? [id] : [])));
}

/**
 * The junctions an edit batch touched, most telling first: a junction's own
 * controls; the junction a road's lanes lead into (its far end for forward
 * lanes); otherwise either end of a road that changed. `before` is the
 * network the batch applied to (a removed road is only there), `after` the
 * one it made.
 */
export function editedJunctions(
  edits: readonly Edit[],
  before: RoadNetwork | null,
  after: RoadNetwork,
): string[] {
  const roads = new Map([...(before?.roads ?? []), ...after.roads].map((r) => [r.id, r]));
  const junctions = new Set([...(before ? junctionsOf(before) : []), ...junctionsOf(after)]);
  const out: string[] = [];
  const add = (...nodes: (string | undefined)[]) => {
    for (const node of nodes)
      if (node && junctions.has(node) && !out.includes(node)) out.push(node);
  };
  for (const edit of [...edits].reverse()) {
    switch (edit.op) {
      case 'setControl':
      case 'updateNode':
      case 'moveNode':
      case 'removeNode':
        add(edit.nodeId);
        break;
      case 'setLanes': {
        const road = roads.get(edit.roadId);
        if (edit.direction === 'forward') add(road?.toNodeId, road?.fromNodeId);
        else add(road?.fromNodeId, road?.toNodeId);
        break;
      }
      case 'setRoadEnd': {
        const road = roads.get(edit.roadId);
        add(edit.end === 'from' ? road?.fromNodeId : road?.toNodeId);
        break;
      }
      case 'addRoad':
        add(edit.road.toNodeId, edit.road.fromNodeId);
        break;
      case 'addNode':
      case 'addSpeedZone':
      case 'updateSpeedZone':
      case 'removeSpeedZone':
        break;
      default: {
        // Any other road edit: either end.
        const road = 'roadId' in edit ? roads.get(edit.roadId) : undefined;
        add(road?.toNodeId, road?.fromNodeId);
      }
    }
  }
  return out;
}

/**
 * An edit batch was applied during this run (an undo and a redo are edits
 * too); `touched` from `editedJunctions`. An edit that touched no junction
 * (a speed zone, a road between two dead ends) has nothing to compare, so it
 * offers no replay; but any edit changes the layout, and becomes the one
 * "Undo last edit" would undo. Not an undo (`undo`): it takes its batch off
 * the history, and what is on top then is not known here, so "Undo last
 * edit" isn't offered until the next edit or redo (Codex, !135).
 */
export function edited(state: Comparison, touched: readonly string[], undo = false): Comparison {
  return {
    ...state,
    current: state.current.last < 0 ? { ...state.current, changedEarly: true } : state.current,
    lastEdited: touched[0] ?? state.lastEdited,
    latestTouched: !undo && touched.length > 0,
    editedThisRun: state.editedThisRun || touched.length > 0,
    targetChanged: state.targetChanged || (state.target !== null && touched.includes(state.target)),
    targetLatest: false,
  };
}

/** What the map tells the comparison: a new run, a whole minute's trips, an applied edit. */
export type CompareAction =
  | { kind: 'newRun' }
  | { kind: 'minute'; event: JunctionDelaysEvent }
  | { kind: 'edited'; touched: readonly string[]; undo?: boolean };

export function compareStep(state: Comparison, action: CompareAction): Comparison {
  switch (action.kind) {
    case 'newRun':
      return newRun(state);
    case 'minute':
      return addMinute(state, action.event);
    case 'edited':
      return edited(state, action.touched, action.undo);
  }
}

function totals(tape: Tape, node: string, through: number): Totals {
  let trips = 0;
  let throughS = 0;
  for (let m = 0; m <= through; m++) {
    const entry = tape.minutes.get(m)?.get(node);
    if (entry) {
      trips += entry.trips;
      throughS += entry.throughS;
    }
  }
  return { trips, throughS };
}

/** What the chip shows; null for no chip. Times are mean seconds through the junction. */
export type ChipState =
  | { kind: 'first' }
  | { kind: 'few'; node: string; trips: number }
  | { kind: 'changed'; node: string }
  | {
      kind: 'better' | 'worse' | 'same';
      node: string;
      beforeS: number;
      afterS: number;
      /** Minutes compared, from the start time. */
      minutes: number;
      /**
       * Why the comparison stops short of where this run has got, or null if
       * it doesn't: the last run stopped there (`rewound`), or one of the two
       * runs changed its layout there (`edited`).
       */
      cutoff: 'rewound' | 'edited' | null;
      /** "Undo last edit" would undo the edit to this junction (no other edit since). */
      undoable: boolean;
    };

/**
 * The chip for where the runs stand. A replay of a layout that differs from
 * the last run's compares its target junction; a run with an edit and
 * nothing to compare offers a replay; a run identical to the last (no edits)
 * shows nothing.
 */
export function chipState(state: Comparison): ChipState | null {
  const { previous, current, target } = state;
  const comparing =
    previous !== null &&
    target !== null &&
    current.startKey !== null &&
    previous.startKey !== current.startKey;
  if (!comparing) return state.editedThisRun ? { kind: 'first' } : null;
  if (state.targetChanged) return { kind: 'changed', node: target };
  // Only the minutes both runs spent on the layouts they started on. None
  // (a run changed before its first whole minute): nothing to compare yet.
  const through = Math.min(current.sameUntil, previous.sameUntil);
  if (through < 0) return { kind: 'first' };
  const before = totals(previous, target, through);
  const after = totals(current, target, through);
  if (before.trips < FEW_TRIPS || after.trips < FEW_TRIPS) {
    return { kind: 'few', node: target, trips: after.trips };
  }
  const beforeS = before.throughS / before.trips;
  const afterS = after.throughS / after.trips;
  const kind =
    afterS <= beforeS - SAME_WITHIN_S
      ? 'better'
      : afterS >= beforeS + SAME_WITHIN_S
        ? 'worse'
        : 'same';
  return {
    kind,
    node: target,
    beforeS,
    afterS,
    minutes: through + 1,
    cutoff:
      current.last <= through
        ? null
        : through === previous.last && previous.sameUntil === previous.last
          ? 'rewound'
          : 'edited',
    undoable: state.targetLatest,
  };
}
