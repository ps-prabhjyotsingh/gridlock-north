import type { Edit } from '@gridlock/contracts';
import type { TranslationKey } from '../i18n';
import type { BuildTool } from './auto-pause';
import { presetBatch } from './intersection-edits';
import { isJunction } from './intersections';
import { addLane, addTurnLane, approachDirection, laneEdits, tappedDirection } from './lanes';
import { mapLookup } from './lookup';
import { roadPoints, type EditorMap, type Selection } from './selection';

// More options (B15, decision 69): a long press or right-click opens a short
// menu for what's under it. Each action opens the matching tool on that item
// and, where it is an edit, proposes the same quoted edit the tool would, so
// it is confirmed (and priced) in the tool's panel as usual.

export type MoreAction =
  | 'removeRoad'
  | 'addLane'
  | 'leftBay'
  | 'rightBay'
  | 'stop'
  | 'signal'
  | 'roundabout'
  | 'timings'
  | 'details';

export const actionLabels: Record<MoreAction, TranslationKey> = {
  removeRoad: 'roads.remove',
  addLane: 'lanes.add',
  leftBay: 'lanes.bay.left',
  rightBay: 'lanes.bay.right',
  stop: 'intersections.preset.stop',
  signal: 'intersections.preset.signal',
  roundabout: 'intersections.preset.roundabout',
  timings: 'more.timings',
  details: 'more.details',
};

/** What an action does: the tool to open (null: no tool), the item to select, and any edit to quote. */
export interface MorePlan {
  tool: BuildTool | null;
  selection: Selection;
  proposal?: { edits: Edit[]; valid: boolean };
  /** Start the road's removal, priced and waiting to confirm ("Remove road" only). */
  remove?: true;
}

/** The road a selected road or lane belongs to. */
function roadOf(map: EditorMap, item: Selection) {
  const lookup = mapLookup(map);
  const id = item.kind === 'lane' ? lookup.lanes.get(item.id)?.roadId : item.id;
  return id === undefined ? undefined : lookup.network?.roads.get(id);
}

/** The actions offered for an item: a road's, a junction's, or just its details. */
export function moreActions(map: EditorMap, item: Selection): MoreAction[] {
  const network = map.network;
  if (!network) return [];
  if (item.kind === 'node') {
    const node = network.nodes.find((n) => n.id === item.id);
    if (!node || !isJunction(network, node.id)) return ['details'];
    return [
      'stop',
      'signal',
      'roundabout',
      ...(node.control === 'signal' ? (['timings'] as const) : []),
      'details',
    ];
  }
  return roadOf(map, item) ? ['removeRoad', 'addLane', 'leftBay', 'rightBay', 'details'] : [];
}

/** What choosing `action` on `item` does. */
export function planAction(map: EditorMap, item: Selection, action: MoreAction): MorePlan | null {
  const network = map.network;
  if (!network) return null;
  if (item.kind === 'node') {
    const node = { kind: 'node', id: item.id } as const;
    switch (action) {
      case 'stop':
      case 'signal':
      case 'roundabout':
        return {
          tool: 'intersections',
          selection: node,
          proposal: { edits: presetBatch(network, item.id, action), valid: true },
        };
      case 'timings':
        return { tool: 'signals', selection: node };
      case 'details':
        return { tool: null, selection: node };
      default:
        return null;
    }
  }
  const road = roadOf(map, item);
  if (!road) return null;
  const tap = item.tap ?? roadPoints(map, road.id)[0]!;
  const selection = { kind: 'road', id: road.id, tap } as const;
  const points = roadPoints(map, road.id);
  switch (action) {
    case 'removeRoad':
      // With no tool, inspecting a road prices its removal, ready to confirm.
      return { tool: null, selection, remove: true };
    case 'details':
      // Just the road's details: no removal started (Codex, !66).
      return { tool: null, selection };
    case 'addLane': {
      const direction = tappedDirection(points, tap);
      return {
        tool: 'lanes',
        selection,
        proposal: laneEdits(road, direction, addLane(road[direction])),
      };
    }
    case 'leftBay':
    case 'rightBay': {
      const direction = approachDirection(points, tap);
      const side = action === 'leftBay' ? 'left' : 'right';
      return {
        tool: 'lanes',
        selection,
        proposal: laneEdits(road, direction, addTurnLane(road[direction], side)),
      };
    }
    default:
      return null;
  }
}
