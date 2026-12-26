import type { LaneGraph, MapSource } from '@gridlock/contracts';
import { buildLaneGraph } from './network-graph';
import { buildSpikeGrid } from './spike-grid';

/** Turns a scenario's map source into the lane graph the sim runs on. */
export function resolveLaneGraph(map: MapSource): LaneGraph {
  switch (map.kind) {
    case 'inline':
      return map.laneGraph;
    case 'spike-grid':
      return buildSpikeGrid(map.params);
    case 'curated':
      throw new Error(`Curated map "${map.mapId}" is not available yet; real maps arrive in M2.`);
    case 'network':
      return buildLaneGraph(map.network);
  }
}
