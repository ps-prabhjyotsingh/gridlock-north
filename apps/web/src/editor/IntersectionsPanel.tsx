import { autoRoundaboutRadiusM, defaultPriorityRoadIds } from '@gridlock/sim';
import type { IntersectionControl } from '@gridlock/contracts';
import { t } from '../i18n/play';
import type { EditorMap, Selection } from './selection';
import type { RoadsController } from './use-roads';
import { controlBatch, presetBatch, sizeOfRadius } from './intersection-edits';
import { arrivingRoads, isJunction, keptGoing } from './intersections';

export function IntersectionsPanel({
  map,
  selection,
  full,
  roads,
}: {
  map: EditorMap | null;
  selection: Selection | null;
  full: boolean;
  roads: RoadsController;
}) {
  const network = map?.network;
  const node =
    selection?.kind === 'node' && network?.nodes.find((node) => node.id === selection.id);
  if (!network || !node || !isJunction(network, node.id)) return <p>{t('intersections.hint')}</p>;
  const { quote } = roads;
  const draft = quote?.edits.find((edit) => edit.op === 'setControl' && edit.nodeId === node.id);
  const control = draft?.op === 'setControl' ? draft.control : node.control;
  // Only roads traffic arrives on, so a hidden road can't count toward the 1–2 chosen.
  const priority = keptGoing(
    network,
    node.id,
    (draft?.op === 'setControl' ? draft.priorityRoadIds : node.priorityRoadIds) ??
      defaultPriorityRoadIds(network, node.id),
  );
  const setRadius = draft?.op === 'setControl' ? draft.roundaboutRadiusM : node.roundaboutRadiusM;
  const radius = setRadius ?? autoRoundaboutRadiusM(network, node.id);
  const size = sizeOfRadius(setRadius);
  const propose = (type: IntersectionControl, ids?: string[]) =>
    roads.propose(controlBatch(network, node.id, type, ids), true);
  return (
    <div className="roads-panel">
      <fieldset disabled={roads.busy}>
        <legend>{t('editor.control')}</legend>
        <div className="road-options">
          {full
            ? (['none', 'stop', 'all_way_stop', 'signal', 'roundabout'] as const).map((type) => (
                <button
                  key={type}
                  aria-pressed={control === type}
                  onClick={() => propose(type, type === 'stop' ? priority : undefined)}
                >
                  {t(`intersections.control.${type}`)}
                </button>
              ))
            : (['stop', 'signal', 'roundabout'] as const).map((preset) => (
                <button
                  key={preset}
                  onClick={() => roads.propose(presetBatch(network, node.id, preset), true)}
                >
                  {t(`intersections.preset.${preset}`)}
                </button>
              ))}
        </div>
        {full && control === 'stop' && (
          <>
            <p>{t('intersections.priority')}</p>
            <div className="road-options">
              {arrivingRoads(network, node.id).map((road) => {
                const selected = priority.includes(road.id);
                const other = network.nodes.find(
                  (other) =>
                    other.id === (road.fromNodeId === node.id ? road.toNodeId : road.fromNodeId),
                )!;
                const dx = other.position[0] - node.position[0];
                const dy = other.position[1] - node.position[1];
                const direction =
                  Math.abs(dx) >= Math.abs(dy)
                    ? dx >= 0
                      ? 'east'
                      : 'west'
                    : dy >= 0
                      ? 'south'
                      : 'north';
                return (
                  <button
                    key={road.id}
                    aria-pressed={selected}
                    disabled={selected ? priority.length === 1 : priority.length >= 2}
                    onClick={() =>
                      propose(
                        'stop',
                        selected ? priority.filter((id) => id !== road.id) : [...priority, road.id],
                      )
                    }
                  >
                    {t('intersections.road', {
                      kind: t(`editor.class.${road.class}`),
                      direction: t(`intersections.direction.${direction}`),
                    })}
                  </button>
                );
              })}
            </div>
          </>
        )}
        {full && control === 'roundabout' && (
          <>
            <p>{t('intersections.size')}</p>
            <p>{t('intersections.radius', { radius })}</p>
            <div className="road-options">
              {(['small', 'standard', 'large'] as const).map((choice) => (
                <button
                  key={choice}
                  aria-pressed={size === choice}
                  onClick={() =>
                    roads.propose(
                      controlBatch(network, node.id, 'roundabout', undefined, choice),
                      true,
                    )
                  }
                >
                  {t(`intersections.size.${choice}`)}
                </button>
              ))}
            </div>
          </>
        )}
      </fieldset>
    </div>
  );
}
