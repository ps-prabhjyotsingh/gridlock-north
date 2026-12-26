import { t } from '../i18n';
import { mapLookup } from './lookup';
import type { EditorMap, Selection } from './selection';

/**
 * The hover tooltip's words (B15, decision 70): a road's kind, speed limit and
 * lanes ("Main road, 50 km/h, 2 lanes"), or a junction's control.
 */
export function tooltipText(map: EditorMap, item: Selection): string | null {
  const lookup = mapLookup(map);
  if (item.kind === 'node') {
    const node = map.network?.nodes.find((n) => n.id === item.id);
    return node ? t(`editor.control.${node.control}`) : null;
  }
  const roadId = item.kind === 'lane' ? lookup.lanes.get(item.id)?.roadId : item.id;
  const road = roadId === undefined ? undefined : lookup.network?.roads.get(roadId);
  if (!road) return null;
  const count = road.forward.length + road.backward.length;
  return t('tooltip.road', {
    kind: t(`editor.class.${road.class}`),
    speed: road.speedLimitKmh,
    lanes: count === 1 ? t('tooltip.lane') : t('tooltip.lanes', { count }),
  });
}
