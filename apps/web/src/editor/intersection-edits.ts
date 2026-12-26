import type { Edit, IntersectionControl, RoadNetwork } from '@gridlock/contracts';
import { autoRoundaboutRadiusM, stopSignPreset } from '@gridlock/sim';
import { isJunction } from './intersections';

export type IntersectionPreset = 'stop' | 'signal' | 'roundabout';
export type RoundaboutSize = 'small' | 'standard' | 'large';

/** Decision 58: Small is 12 m; Large is the automatic radius plus 8 m, up to the contract's 40 m. */
const SMALL_RADIUS_M = 12;
const LARGE_EXTRA_M = 8;
const MAX_RADIUS_M = 40;

export function sizeOfRadius(radiusM: number | undefined): RoundaboutSize {
  if (radiusM === undefined) return 'standard';
  return radiusM === SMALL_RADIUS_M ? 'small' : 'large';
}

/** Only include settings belonging to the selected control; setControl replaces them all. */
export function controlBatch(
  network: RoadNetwork,
  nodeId: string,
  control: IntersectionControl,
  priorityRoadIds?: string[],
  size: RoundaboutSize = 'standard',
): Edit[] {
  if (!isJunction(network, nodeId)) return [];
  return [
    {
      op: 'setControl',
      nodeId,
      control,
      ...(control === 'stop' && priorityRoadIds ? { priorityRoadIds: [...priorityRoadIds] } : {}),
      ...(control === 'roundabout' && size !== 'standard'
        ? {
            roundaboutRadiusM:
              size === 'small'
                ? SMALL_RADIUS_M
                : Math.min(MAX_RADIUS_M, autoRoundaboutRadiusM(network, nodeId) + LARGE_EXTRA_M),
          }
        : {}),
    },
  ];
}

export function presetBatch(
  network: RoadNetwork,
  nodeId: string,
  preset: IntersectionPreset,
): Edit[] {
  return controlBatch(
    network,
    nodeId,
    preset === 'stop' ? stopSignPreset(network, nodeId) : preset,
  );
}
