import type {
  NetworkNode,
  NetworkSignalPhase,
  NetworkSignalPlan,
  RoadNetwork,
  SignalGreen,
} from '@gridlock/contracts';
import {
  CLASS_RANK,
  balancedPlan,
  endsAtNode,
  priorityRoads,
  ringRadius,
  type NodeEnd,
} from './network-graph';

// The settings the editor's presets start from (B10 Intersections tool, B11
// Signal panel). Each matches the choice the lane graph makes for a junction
// whose settings are left out, so a panel can show the current setting and
// edit it. Plain data in and out: the editor imports these from
// `@gridlock/sim` and sends the result in a `setControl` edit.

/** "Favour main road": the main road's phase gets this many times the green of each other phase. */
const MAIN_ROAD_SHARE = 2;
/** "Add left-turn arrow": the protected left phase before the main road's green. */
export const LEADING_LEFT_PHASE = { greenS: 8, amberS: 3, allRedS: 1 } as const;

/**
 * The control the Stop sign preset makes: a two-way stop where roads of
 * different classes meet, so the biggest keeps going, and an all-way stop
 * where every road has the same class (decision 57).
 */
export function stopSignPreset(network: RoadNetwork, nodeId: string): 'stop' | 'all_way_stop' {
  const { ends } = endsAtNode(network, nodeId);
  const classes = new Set(ends.map((end) => CLASS_RANK[end.road.class]));
  return classes.size <= 1 ? 'all_way_stop' : 'stop';
}

/**
 * The roads that keep going at a two-way stop here when its `priorityRoadIds`
 * are left out: the roads of the highest class, or the pair of them facing
 * each other most squarely.
 */
export function defaultPriorityRoadIds(network: RoadNetwork, nodeId: string): string[] {
  const { node, ends } = endsAtNode(network, nodeId);
  if (ends.length === 0) return [];
  return mainRoadIds(node, ends);
}

/** The ring radius the lane graph gives a roundabout here when its radius is left out (12–40 m). */
export function autoRoundaboutRadiusM(network: RoadNetwork, nodeId: string): number {
  const { node, ends } = endsAtNode(network, nodeId);
  return ringRadius({ id: node.id, position: node.position, control: 'roundabout' }, ends);
}

/**
 * The plan a signal here runs when its `signalPlan` is left out: roads facing
 * each other share a phase, each 20 s green, 3 s amber and 2 s all-red. Throws
 * `LaneGraphBuildError` (`invalid_control`) where traffic arrives from fewer
 * than two roads.
 */
export function balancedSignalPlan(network: RoadNetwork, nodeId: string): NetworkSignalPlan {
  const { node, ends } = endsAtNode(network, nodeId);
  return balancedPlan(node, ends);
}

/**
 * "Favour main road" (decision 60): the balanced plan with the main road's
 * phase given twice the green of each other phase in the same cycle, so side
 * roads wait no longer: 27 s and 13 s where two phases share 40 s.
 */
export function favourMainRoadPlan(network: RoadNetwork, nodeId: string): NetworkSignalPlan {
  const { node, ends } = endsAtNode(network, nodeId);
  const plan = balancedPlan(node, ends);
  const main = mainPhase(plan, mainRoadIds(node, ends));
  const others = plan.phases.length - 1;
  const total = plan.phases.reduce((sum, phase) => sum + phase.greenS, 0);
  const otherS = Math.round(total / (others + MAIN_ROAD_SHARE));
  return {
    ...plan,
    phases: plan.phases.map((phase, p) => ({
      ...phase,
      greenS: p === main ? total - otherS * others : otherS,
    })),
  };
}

/**
 * "Add left-turn arrow" (decision 61): a phase before the main road's green
 * in which the main road's approaches turn left together. Their lefts stay
 * allowed in the main green after it, where they give way again, because a
 * movement green in two phases in a row stays green (decision 24). `plan`
 * defaults to the balanced plan; a plan that already leads with those lefts
 * comes back unchanged.
 */
export function withLeadingLefts(
  network: RoadNetwork,
  nodeId: string,
  plan: NetworkSignalPlan = balancedSignalPlan(network, nodeId),
): NetworkSignalPlan {
  const { node, ends } = endsAtNode(network, nodeId);
  const roads = mainRoadIds(node, ends);
  const main = mainPhase(plan, roads);
  const lefts: SignalGreen[] = plan.phases[main]!.green.filter(
    (green) => roads.includes(green.fromRoadId) && green.movements.includes('left'),
  ).map((green) => ({ fromRoadId: green.fromRoadId, movements: ['left'] }));
  if (lefts.length === 0) return plan;
  const before = plan.phases[(main - 1 + plan.phases.length) % plan.phases.length]!;
  if (sameGreens(before.green, lefts)) return plan;
  const leading: NetworkSignalPhase = { green: lefts, ...LEADING_LEFT_PHASE };
  return {
    ...plan,
    phases: [...plan.phases.slice(0, main), leading, ...plan.phases.slice(main)],
  };
}

/** The main road at a junction: the roads a two-way stop there would let keep going. */
function mainRoadIds(node: NetworkNode, ends: readonly NodeEnd[]): string[] {
  return priorityRoads({ id: node.id, position: node.position, control: 'stop' }, ends);
}

/**
 * The phase giving the main road the most movements, so a leading left phase
 * never counts as the main green; the first on a tie.
 */
function mainPhase(plan: NetworkSignalPlan, roads: readonly string[]): number {
  let best = 0;
  let bestCount = -1;
  plan.phases.forEach((phase, p) => {
    const count = phase.green
      .filter((green) => roads.includes(green.fromRoadId))
      .reduce((sum, green) => sum + green.movements.length, 0);
    if (count > bestCount) {
      best = p;
      bestCount = count;
    }
  });
  return best;
}

function sameGreens(a: readonly SignalGreen[], b: readonly SignalGreen[]): boolean {
  const key = (greens: readonly SignalGreen[]) =>
    greens
      .map((green) => `${green.fromRoadId}:${[...green.movements].sort().join(',')}`)
      .sort()
      .join(';');
  return key(a) === key(b);
}
