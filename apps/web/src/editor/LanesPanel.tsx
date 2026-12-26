import { useId, useState } from 'react';
import type { Direction, NetworkLane } from '@gridlock/contracts';
import { t } from '../i18n/play';
import { HudIcon } from '../hud/icons';
import type { EditorMap, Selection } from './selection';
import { roadPoints } from './selection';
import { mapLookup } from './lookup';
import { Stepper } from './Stepper';
import type { RoadsController } from './use-roads';
import {
  addLane,
  addTurnLane,
  approachDirection,
  bayFits,
  BAY_BIG_STEP_M,
  BAY_MIN_M,
  changedDirection,
  laneEdits,
  laneRows,
  moveBay,
  removeLane,
  stepBay,
  toggleArrow,
  travelCompass,
  validLanes,
} from './lanes';
import { junctionName } from './why';

const ARROWS = ['left', 'through', 'right'] as const;

/**
 * The Lanes tool (03-components.md › Lanes): one direction of the tapped
 * road at a time, to begin with the lanes arriving at the junction nearest
 * the tap. Presets add a lane or a turn bay. Full controls are the design's
 * grid: a row for each lane from the middle of the road out to the kerb,
 * with a toggle for each way it lets traffic go, and a stepper for a bay's
 * length.
 */
export function LanesPanel({
  map,
  selection,
  full,
  roads,
}: {
  map: EditorMap;
  selection: Selection;
  full: boolean;
  roads: RoadsController;
}) {
  const [choosingBay, setChoosingBay] = useState(false);
  const keepOne = useId();
  const lookup = mapLookup(map);
  const lane = lookup.lanes.get(selection.id);
  const road = lookup.network?.roads.get(lane?.roadId ?? selection.id);
  const points = road ? roadPoints(map, road.id) : [];
  const tap = selection.tap ?? lane?.points[0] ?? points[0];
  // The direction on show: the one an edit being priced changes (an action
  // from the more-options menu), else the lanes arriving at the junction
  // nearest the tap; then whichever the player switches to.
  const proposed = road ? changedDirection(road, roads.quote?.edits ?? []) : null;
  const opening = (): Direction =>
    !road || !tap ? 'forward' : (proposed ?? approachDirection(points, tap));
  const [direction, setDirection] = useState<Direction>(opening);
  // The card stays open for a new tap on the same road, or an action from the
  // more-options menu: the direction follows, so a price is never shown
  // under the other direction's lanes. A switch the player makes stays.
  const tapKey = `${selection.id}:${tap?.[0] ?? ''},${tap?.[1] ?? ''}`;
  const [shownFor, setShownFor] = useState(tapKey);
  if (shownFor !== tapKey) {
    setShownFor(tapKey);
    setDirection(opening());
  } else if (proposed !== null && proposed !== direction) {
    setDirection(proposed);
  }
  if (!road || !tap) return <p>{t('editor.selectLane')}</p>;

  const draft = { ...road };
  for (const edit of roads.quote?.edits ?? []) {
    if (edit.op === 'setLanes' && edit.roadId === road.id) draft[edit.direction] = edit.lanes;
  }
  const lanes = draft[direction];
  const change = (next: NetworkLane[]) => {
    const { edits, valid } = laneEdits(draft, direction, next);
    roads.propose(edits, valid);
  };
  // The worker's quote remains authoritative: junction widening and tapers can
  // reduce the space below this centreline bound.
  const maxBay = Math.min(
    300,
    Math.floor(
      points
        .slice(1)
        .reduce((sum, p, i) => sum + Math.hypot(p[0] - points[i]![0], p[1] - points[i]![1]), 0),
    ),
  );
  const compass = (which: Direction) => t(`editor.direction.${travelCompass(points, which)}`);
  const arrivesAt = direction === 'forward' ? road.toNodeId : road.fromNodeId;
  const rows = laneRows(lanes);
  const rowName = (row: (typeof rows)[number]) =>
    row.bay
      ? t(`lanes.bay.${row.index === 0 ? 'left' : 'right'}`)
      : t('lanes.row.lane', { number: row.number! });
  const bays = rows.filter((row) => row.bay);
  const hasBay = (side: 'left' | 'right') =>
    lanes[side === 'left' ? 0 : lanes.length - 1]?.bayLengthM !== undefined && lanes.length > 0;

  return (
    <div className="roads-panel lanes-panel">
      <fieldset disabled={roads.busy}>
        <legend className="sr-only">{t('lanes.presets')}</legend>
        {/* Which way: the two directions of travel, by the compass. */}
        <div className="segment lanes-way" role="group" aria-label={t('lanes.way')}>
          {(['forward', 'backward'] as const).map((which) => (
            <button
              key={which}
              aria-pressed={which === direction}
              onClick={() => {
                if (which === direction) return;
                // A price for the other direction's change would go unseen: drop it.
                roads.cancel();
                setDirection(which);
                setChoosingBay(false);
              }}
            >
              {compass(which)}
            </button>
          ))}
        </div>
        <p className="card-note">
          {t('lanes.where', {
            direction: compass(direction),
            junction: junctionName(map, arrivesAt, t('lanes.where.unnamed')),
          })}
        </p>
        {lanes.length === 0 && <p>{t('lanes.empty')}</p>}
        {!full && (
          <>
            <div className="chips">
              <button className="chip" onClick={() => change(addLane(lanes))}>
                {t('lanes.add')}
              </button>
              <button
                className="chip"
                aria-expanded={choosingBay}
                disabled={lanes.length === 0}
                onClick={() => setChoosingBay(!choosingBay)}
              >
                {t('lanes.addTurn')}
              </button>
            </div>
            {choosingBay && (
              <div className="chips" role="group" aria-label={t('lanes.turnSide')}>
                {(['left', 'right'] as const).map((side) => (
                  <button
                    key={side}
                    className="chip"
                    // One bay to a side: it is the outermost lane there.
                    disabled={hasBay(side)}
                    onClick={() => change(addTurnLane(lanes, side))}
                  >
                    {t(`lanes.bay.${side}`)}
                  </button>
                ))}
              </div>
            )}
            {lanes.length > 0 && (
              <ol className="lanes-list">
                {rows.map((row) => (
                  <li key={row.index}>
                    {t('lanes.description', {
                      number: row.index + 1,
                      arrows: row.arrows
                        .map((arrow) => t(`editor.turn.${arrow}`))
                        .join(t('editor.separator')),
                    })}
                    {row.bay
                      ? t('lanes.bayLength', { length: lanes[row.index]!.bayLengthM! })
                      : t('lanes.fullLength')}
                  </li>
                ))}
              </ol>
            )}
          </>
        )}
        {full && lanes.length > 0 && (
          <>
            <span id={keepOne} className="sr-only">
              {t('lanes.keepOne')}
            </span>
            <table className="lanes-grid">
              <caption className="sr-only">{t('lanes.grid')}</caption>
              <thead>
                <tr>
                  <td />
                  {ARROWS.map((arrow) => (
                    <th key={arrow} scope="col">
                      {t(`lanes.col.${arrow}`)}
                    </th>
                  ))}
                  <td />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.index}>
                    <th scope="row">{rowName(row)}</th>
                    {ARROWS.map((arrow) => {
                      const next = toggleArrow(lanes, row.index, arrow);
                      return (
                        <td key={arrow}>
                          <button
                            className="lane-cell"
                            aria-pressed={row.arrows.includes(arrow)}
                            aria-label={t('lanes.cell', {
                              lane: rowName(row),
                              turn: t(`editor.turn.${arrow}`),
                            })}
                            // A lane keeps at least one way to go: its last one
                            // stays reachable, and says why it can't be turned off.
                            aria-disabled={next === null ? true : undefined}
                            aria-describedby={next === null ? keepOne : undefined}
                            onClick={() => next && change(next)}
                          >
                            <HudIcon name={arrow} />
                          </button>
                        </td>
                      );
                    })}
                    <td>
                      <button
                        className="lane-remove"
                        aria-label={t('lanes.remove', { lane: rowName(row) })}
                        title={t('lanes.remove', { lane: rowName(row) })}
                        disabled={
                          !validLanes(
                            removeLane(lanes, row.index),
                            direction === 'backward' && road.backward.length === 0,
                          )
                        }
                        onClick={() => change(removeLane(lanes, row.index))}
                      >
                        <HudIcon name="close" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="card-note">{t('lanes.order')}</p>
            {bays.map((bay) => {
              const length = lanes[bay.index]!.bayLengthM!;
              const label = t('lanes.length', { bay: rowName(bay) });
              return (
                <div className="lanes-bay" key={bay.index}>
                  <span>{label}</span>
                  <Stepper
                    label={label}
                    value={t(bayFits(length) === 1 ? 'lanes.bayFitsOne' : 'lanes.bayFits', {
                      length,
                      cars: bayFits(length),
                    })}
                    lessOff={length <= BAY_MIN_M}
                    moreOff={length >= maxBay}
                    big={BAY_BIG_STEP_M}
                    onStep={(count) => {
                      const next = stepBay(length, count, maxBay);
                      change(
                        lanes.map((old, i) =>
                          i === bay.index ? { ...old, bayLengthM: next } : old,
                        ),
                      );
                    }}
                  />
                  {/* A lone bay can change sides; with one on each side there is nowhere to move to. */}
                  {bays.length === 1 && (
                    <button
                      className="chip"
                      onClick={() =>
                        change(moveBay(lanes, bay.index, bay.index === 0 ? 'right' : 'left'))
                      }
                    >
                      {t(bay.index === 0 ? 'lanes.toRight' : 'lanes.toLeft')}
                    </button>
                  )}
                </div>
              );
            })}
          </>
        )}
        {full && (
          <div className="chips">
            <button className="chip" onClick={() => change(addLane(lanes))}>
              {t('lanes.add')}
            </button>
            {lanes.length > 0 &&
              (['left', 'right'] as const).map((side) => (
                <button
                  key={side}
                  className="chip"
                  disabled={hasBay(side)}
                  onClick={() => change(addTurnLane(lanes, side))}
                >
                  {t(`lanes.addBay.${side}`)}
                </button>
              ))}
          </div>
        )}
      </fieldset>
    </div>
  );
}
