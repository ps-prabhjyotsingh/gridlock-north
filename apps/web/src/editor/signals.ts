import type {
  Edit,
  LaneArrow,
  NetworkSignalPhase,
  NetworkSignalPlan,
  RoadNetwork,
} from '@gridlock/contracts';
import {
  balancedSignalPlan,
  favourMainRoadPlan,
  withLeadingLefts,
  LEADING_LEFT_PHASE,
} from '@gridlock/sim';
import { isJunction, junctionRoads } from './intersections';

export const timingLimits = { greenS: [5, 90], amberS: [3, 6], allRedS: [0, 4] } as const;
export type SignalPreset = 'balanced' | 'main' | 'left';
export function signalBatch(
  network: RoadNetwork,
  nodeId: string,
  plan?: NetworkSignalPlan,
): Edit[] {
  if (
    !isJunction(network, nodeId) ||
    network.nodes.find((node) => node.id === nodeId)?.control !== 'signal'
  )
    return [];
  return [{ op: 'setControl', nodeId, control: 'signal', ...(plan ? { signalPlan: plan } : {}) }];
}
export function presetPlan(
  network: RoadNetwork,
  nodeId: string,
  preset: SignalPreset,
  current: NetworkSignalPlan,
) {
  return preset === 'balanced'
    ? balancedSignalPlan(network, nodeId)
    : preset === 'main'
      ? favourMainRoadPlan(network, nodeId)
      : withLeadingLefts(network, nodeId, current);
}
export function sameSignalPlan(a: NetworkSignalPlan, b: NetworkSignalPlan): boolean {
  const key = (plan: NetworkSignalPlan) =>
    JSON.stringify({
      offsetS: plan.offsetS,
      phases: plan.phases.map((phase) => ({
        greenS: phase.greenS,
        amberS: phase.amberS,
        allRedS: phase.allRedS,
        green: phase.green
          .map((green) => ({
            fromRoadId: green.fromRoadId,
            movements: [...green.movements].sort(),
          }))
          .sort((a, b) => a.fromRoadId.localeCompare(b.fromRoadId)),
      })),
    });
  return key(a) === key(b);
}
export function validSignalPlan(plan: NetworkSignalPlan): boolean {
  return (
    plan.phases.length >= 2 &&
    plan.phases.every(
      (phase) =>
        Object.entries(timingLimits).every(([key, [min, max]]) => {
          const value = phase[key as keyof typeof timingLimits];
          return Number.isInteger(value) && value >= min && value <= max;
        }) &&
        phase.green.length > 0 &&
        new Set(phase.green.map((green) => green.fromRoadId)).size === phase.green.length &&
        phase.green.every(
          (green) =>
            green.movements.length > 0 && new Set(green.movements).size === green.movements.length,
        ),
    )
  );
}
export function toggleMovement(
  phase: NetworkSignalPhase,
  roadId: string,
  movement: LaneArrow,
): NetworkSignalPhase {
  const current = phase.green.find((green) => green.fromRoadId === roadId)?.movements ?? [];
  const movements = current.includes(movement)
    ? current.filter((item) => item !== movement)
    : [...current, movement];
  return {
    ...phase,
    green: [
      ...phase.green.filter((green) => green.fromRoadId !== roadId),
      ...(movements.length ? [{ fromRoadId: roadId, movements }] : []),
    ],
  };
}
export function protectedLeft(roadId: string): NetworkSignalPhase {
  return { ...LEADING_LEFT_PHASE, green: [{ fromRoadId: roadId, movements: ['left'] }] };
}
export function movePhase(
  plan: NetworkSignalPlan,
  index: number,
  delta: number,
): NetworkSignalPlan {
  const phases = [...plan.phases];
  const target = index + delta;
  if (index < 0 || index >= phases.length || target < 0 || target >= phases.length) return plan;
  [phases[index], phases[target]] = [phases[target]!, phases[index]!];
  return { ...plan, phases };
}
// The signal timing card (03-components.md › Signal timing): one cycle as a
// strip, a row for each phase, and steppers for the phase that is open.

/** How long one cycle of the lights takes: every phase's green, amber and all-red. */
export function cycleSeconds(plan: NetworkSignalPlan): number {
  return plan.phases.reduce((sum, phase) => sum + phase.greenS + phase.amberS + phase.allRedS, 0);
}

/**
 * One of a phase's times, `count` seconds longer or shorter, kept within its
 * limits. A time that isn't whole (from a saved or imported plan) comes to
 * the next whole second the way it is pressed: 12.6 + 1 is 13, 12.4 − 1 is 12.
 */
export function stepTiming(value: number, key: keyof typeof timingLimits, count: number): number {
  const [min, max] = timingLimits[key];
  const from = count > 0 ? Math.floor(value) : Math.ceil(value);
  return Math.max(min, Math.min(max, from + count));
}

type Moves = 'left' | 'all' | 'through' | 'mixed';

/** What a set of moves is, for a name: only left turns (an arrow), everything, straight on with no left turn, or some other mix. */
function movesKind(movements: readonly LaneArrow[]): Moves {
  const moves = new Set(movements);
  if (moves.size === 1 && moves.has('left')) return 'left';
  if (moves.has('left') && moves.has('through') && moves.has('right')) return 'all';
  if (moves.has('through') && !moves.has('left')) return 'through';
  return 'mixed';
}

/** What a phase lets go, over all its roads together. */
export function phaseMoves(phase: NetworkSignalPhase): Moves {
  return movesKind(phase.green.flatMap((green) => green.movements));
}

/**
 * A phase's roads, grouped by what each may do, in the order they come: a
 * phase that gives King St a left arrow and Main St straight on and right is
 * two groups, so its name never says a road may do what it can't.
 */
export function phaseGroups(
  phase: NetworkSignalPhase,
): { moves: Moves; movements: LaneArrow[]; roadIds: string[] }[] {
  const order: LaneArrow[] = ['left', 'through', 'right'];
  const groups: { moves: Moves; movements: LaneArrow[]; roadIds: string[] }[] = [];
  for (const green of phase.green) {
    const movements = order.filter((move) => green.movements.includes(move));
    const same = groups.find((group) => group.movements.join() === movements.join());
    if (same) {
      if (!same.roadIds.includes(green.fromRoadId)) same.roadIds.push(green.fromRoadId);
    } else groups.push({ moves: movesKind(movements), movements, roadIds: [green.fromRoadId] });
  }
  return groups;
}

export function signalApproaches(network: RoadNetwork, nodeId: string) {
  const node = network.nodes.find((node) => node.id === nodeId)!;
  return junctionRoads(network, nodeId)
    .filter((road) => road.toNodeId === nodeId || road.backward.length > 0)
    .map((road) => {
      const other = network.nodes.find(
        (other) => other.id === (road.fromNodeId === nodeId ? road.toNodeId : road.fromNodeId),
      )!;
      const dx = other.position[0] - node.position[0],
        dy = other.position[1] - node.position[1];
      const direction =
        Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'east' : 'west') : dy >= 0 ? 'south' : 'north';
      return { road, direction } as const;
    });
}
