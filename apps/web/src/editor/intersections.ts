import type { RoadNetwork } from '@gridlock/contracts';

// Kept free of `@gridlock/sim` imports: the context panel (in the entry chunk)
// uses these, while the batch builders in `intersection-edits.ts` load with
// the lazy Intersections panel.

export function junctionRoads(network: RoadNetwork, nodeId: string) {
  return network.roads.filter((road) => road.fromNodeId === nodeId || road.toNodeId === nodeId);
}

/** The roads traffic arrives on at a node: the ones a two-way stop can let keep going. */
export function arrivingRoads(network: RoadNetwork, nodeId: string) {
  return junctionRoads(network, nodeId).filter(
    (road) => road.toNodeId === nodeId || road.backward.length > 0,
  );
}

/**
 * The roads shown as keeping going at a two-way stop: the chosen ones (or the
 * default), keeping only roads traffic arrives on, so the choice and the
 * buttons the panel shows always agree.
 */
export function keptGoing(network: RoadNetwork, nodeId: string, chosen: readonly string[]) {
  const arriving = new Set(arrivingRoads(network, nodeId).map((road) => road.id));
  return chosen.filter((id) => arriving.has(id));
}

export function isJunction(network: RoadNetwork, nodeId: string): boolean {
  return (
    network.nodes.some((node) => node.id === nodeId) && junctionRoads(network, nodeId).length >= 3
  );
}
