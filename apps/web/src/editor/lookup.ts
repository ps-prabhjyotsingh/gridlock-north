import type { LaneGraph, RoadNetwork } from '@gridlock/contracts';

export function networkLookup(network: RoadNetwork) {
  const nodes = new Map(network.nodes.map((node) => [node.id, node]));
  const roads = new Map(network.roads.map((road) => [road.id, road]));
  const paths = new Map(
    network.roads.map((road) => [
      road.id,
      [
        nodes.get(road.fromNodeId)!.position,
        ...(road.via ?? []),
        nodes.get(road.toNodeId)!.position,
      ],
    ]),
  );
  const roadsAt = new Map<string, typeof network.roads>();
  for (const road of network.roads)
    for (const id of [road.fromNodeId, road.toNodeId]) {
      const list = roadsAt.get(id) ?? [];
      list.push(road);
      roadsAt.set(id, list);
    }
  return { nodes, roads, paths, roadsAt };
}
export type NetworkLookup = ReturnType<typeof networkLookup>;

interface MapSource {
  graph: LaneGraph;
  network?: RoadNetwork;
}
const cache = new WeakMap<MapSource, ReturnType<typeof buildLookup>>();
function buildLookup(map: MapSource) {
  const network = map.network && networkLookup(map.network);
  const lanes = new Map(map.graph.lanes.map((lane) => [lane.id, lane]));
  const connectors = new Map<string, typeof map.graph.lanes>();
  const widths = new Map<string, number>();
  for (const lane of map.graph.lanes) {
    if (lane.kind === 'connector' && lane.nodeId) {
      const list = connectors.get(lane.nodeId) ?? [];
      list.push(lane);
      connectors.set(lane.nodeId, list);
    } else if (lane.roadId) widths.set(lane.roadId, (widths.get(lane.roadId) ?? 0) + lane.widthM);
  }
  return {
    network,
    lanes,
    connectors,
    widths,
    nodes: new Map((map.network?.nodes ?? map.graph.nodes).map((node) => [node.id, node])),
    paths: network?.paths ?? new Map(map.graph.roads.map((road) => [road.id, road.centreline])),
    roads: new Map(map.graph.roads.map((road) => [road.id, road])),
  };
}
/** Built once when a worker map arrives; reused by every pointer move. */
export function mapLookup(map: MapSource) {
  let lookup = cache.get(map);
  if (!lookup) {
    lookup = buildLookup(map);
    cache.set(map, lookup);
  }
  return lookup;
}
