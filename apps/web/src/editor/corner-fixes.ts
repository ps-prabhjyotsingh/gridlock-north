import type { Edit, JunctionCause, NetworkSignalPlan } from '@gridlock/contracts';
import { balancedSignalPlan } from '@gridlock/sim';
import type { TranslationKey } from '../i18n';
import { presetBatch } from './intersection-edits';
import { isJunction } from './intersections';
import { addLane, addTurnLane, approachDirection, laneEdits } from './lanes';
import { mapLookup } from './lookup';
import type { EditorMap } from './selection';
import { presetPlan, sameSignalPlan, signalBatch } from './signals';

// The fixes a junction's card offers (03-components.md › Corner card: "Try
// here" where the sim names a cause, "General fixes" where it can't). Each is
// an edit a tool would propose, so it is priced and built the same way. This
// module reaches the sim's control presets, so it loads with the card's lazy
// parts, not with the first screen.

export type FixKind =
  | 'leftArrow'
  | 'leftBay'
  | 'balanced'
  | 'favourMain'
  | 'signal'
  | 'addLane'
  | 'roundabout'
  | 'stop';

export interface CornerFix {
  kind: FixKind;
  /** Stable among a junction's fixes: the kind, and the road for a fix made to one road. */
  id: string;
  label: TranslationKey;
  /** The road a lane fix is made to, by name, where it has one. */
  road?: string;
  edits: Edit[];
}

/** At most this many tiles: the card's row holds three. */
export const MAX_FIXES = 3;

const labels: Record<FixKind, TranslationKey> = {
  leftArrow: 'signals.preset.left',
  leftBay: 'lanes.bay.left',
  balanced: 'corner.fix.balanced',
  favourMain: 'signals.preset.main',
  signal: 'intersections.preset.signal',
  addLane: 'lanes.add',
  roundabout: 'intersections.preset.roundabout',
  stop: 'intersections.preset.stop',
};

/**
 * The fixes to offer at a junction, the likeliest first, at most three.
 * `cause` is what the sim says is wrong there, if it can; `busiestRoadId` is
 * the road with the longest queue into the junction, for "Add a lane". A fix
 * that would change nothing (traffic lights where there are lights already,
 * the timing a signal already has) is left out.
 */
export function cornerFixes(
  map: EditorMap,
  nodeId: string,
  hint: { cause?: JunctionCause; busiestRoadId?: string } = {},
): CornerFix[] {
  const network = map.network;
  const node = network?.nodes.find((item) => item.id === nodeId);
  if (!network || !node || !isJunction(network, nodeId)) return [];
  const lookup = mapLookup(map);
  const fixes: CornerFix[] = [];
  const add = (kind: FixKind, edits: Edit[], roadId?: string) => {
    if (edits.length === 0 || fixes.some((fix) => fix.kind === kind)) return;
    const road = roadId === undefined ? undefined : lookup.network?.roads.get(roadId);
    fixes.push({
      kind,
      id: roadId === undefined ? kind : `${kind}:${roadId}`,
      label: labels[kind],
      ...(road?.name ? { road: road.name } : {}),
      edits,
    });
  };

  /** A change to the lanes of the road `roadId` on its way into this junction. */
  const lanes = (kind: 'leftBay' | 'addLane', roadId: string | undefined) => {
    const road = roadId === undefined ? undefined : lookup.network?.roads.get(roadId);
    const points = road && lookup.paths.get(road.id);
    if (!road || !points) return;
    const direction = approachDirection(points, node.position);
    // A one-way road leading away has no lanes arriving here to change.
    if (road[direction].length === 0) return;
    const next =
      kind === 'leftBay' ? addTurnLane(road[direction], 'left') : addLane(road[direction]);
    const proposal = laneEdits(road, direction, next);
    if (proposal.valid) add(kind, proposal.edits, road.id);
  };
  /**
   * A signal timing preset for the road the sim named, unless the lights run
   * it already, and only if it helps that road: an arrow must give its left
   * turn a phase of its own, and a retiming must give it more green. A preset
   * that helps some other road instead would make the named trouble worse.
   */
  const timing = (kind: 'leftArrow' | 'balanced' | 'favourMain', roadId: string) => {
    if (node.control !== 'signal') return;
    const current = node.signalPlan ?? balancedSignalPlan(network, nodeId);
    const preset = kind === 'leftArrow' ? 'left' : kind === 'balanced' ? 'balanced' : 'main';
    const plan = presetPlan(network, nodeId, preset, current);
    if (sameSignalPlan(plan, current)) return;
    const helps =
      kind === 'leftArrow'
        ? protectedLeft(plan, roadId) && !protectedLeft(current, roadId)
        : greenFor(plan, roadId) > greenFor(current, roadId);
    if (helps) add(kind, signalBatch(network, nodeId, plan));
  };
  /** Another kind of control, unless the junction has it already. */
  const control = (kind: 'signal' | 'roundabout' | 'stop') => {
    const has =
      kind === 'stop'
        ? node.control === 'stop' || node.control === 'all_way_stop'
        : node.control === kind;
    if (!has) add(kind, presetBatch(network, nodeId, kind));
  };

  const { cause } = hint;
  if (cause?.kind === 'leftTurnStarved') {
    timing('leftArrow', cause.roadId);
    lanes('leftBay', cause.roadId);
  } else if (cause?.kind === 'longRed') {
    timing('balanced', cause.roadId);
    timing('favourMain', cause.roadId);
  }
  // The general fixes, which also fill the row after a cause's own.
  control('signal');
  lanes('addLane', hint.busiestRoadId ?? biggestRoad(map, nodeId));
  control('roundabout');
  control('stop');
  return fixes.slice(0, MAX_FIXES);
}

/** Seconds of green a cycle gives a road, for any of its moves. */
export function greenFor(plan: NetworkSignalPlan, roadId: string): number {
  return plan.phases
    .filter((phase) => phase.green.some((green) => green.fromRoadId === roadId))
    .reduce((sum, phase) => sum + phase.greenS, 0);
}

/** Whether a road's left turn has a phase with no road going straight through: an arrow. */
export function protectedLeft(plan: NetworkSignalPlan, roadId: string): boolean {
  return plan.phases.some(
    (phase) =>
      phase.green.some(
        (green) => green.fromRoadId === roadId && green.movements.includes('left'),
      ) && phase.green.every((green) => !green.movements.includes('through')),
  );
}

/** The road with the most lanes arriving at a junction (the first of equals, by id). */
function biggestRoad(map: EditorMap, nodeId: string): string | undefined {
  const lookup = mapLookup(map);
  const here = lookup.nodes.get(nodeId);
  if (!here) return undefined;
  return [...(lookup.network?.roadsAt.get(nodeId) ?? [])]
    .map((road) => {
      const points = lookup.paths.get(road.id)!;
      return { id: road.id, lanes: road[approachDirection(points, here.position)].length };
    })
    .sort((a, b) => b.lanes - a.lanes || a.id.localeCompare(b.id))[0]?.id;
}

/** Whether two batches of edits are the same edit: the fix a quote on screen is for. */
export function sameEdits(a: readonly Edit[], b: readonly Edit[]): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
