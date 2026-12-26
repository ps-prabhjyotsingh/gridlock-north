import { useId, useState } from 'react';
import { balancedSignalPlan } from '@gridlock/sim';
import type { NetworkSignalPhase, NetworkSignalPlan } from '@gridlock/contracts';
import { t } from '../i18n/play';
import { HudIcon } from '../hud/icons';
import type { EditorMap, Selection } from './selection';
import { Stepper } from './Stepper';
import type { RoadsController } from './use-roads';
import { isJunction } from './intersections';
import {
  cycleSeconds,
  movePhase,
  phaseGroups,
  presetPlan,
  protectedLeft,
  sameSignalPlan,
  signalApproaches,
  signalBatch,
  stepTiming,
  timingLimits,
  toggleMovement,
  validSignalPlan,
} from './signals';

const TIMINGS = Object.keys(timingLimits) as (keyof typeof timingLimits)[];
const MOVES = ['left', 'through', 'right'] as const;

/**
 * The Lights tool (03-components.md › Signal timing): one cycle of a
 * junction's lights as a strip, each phase's green, amber and all-red drawn
 * to its length, and a row for each phase. Presets swap the whole plan. Full
 * controls open one phase at a time: steppers for its three times, a toggle
 * for each way each road may go on its green, and its place in the cycle.
 */
export function SignalsPanel({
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
  // The phase that is open under Full controls.
  const [open, setOpen] = useState(0);
  const phaseId = useId();
  const network = map?.network;
  const node =
    selection?.kind === 'node' && network?.nodes.find((node) => node.id === selection.id);
  if (!network || !node || node.control !== 'signal' || !isJunction(network, node.id))
    return <p>{t('signals.hint')}</p>;
  const { quote } = roads;
  const draft = quote?.edits.find((edit) => edit.op === 'setControl' && edit.nodeId === node.id);
  const current = node.signalPlan ?? balancedSignalPlan(network, node.id);
  const plan =
    draft?.op === 'setControl'
      ? (draft.signalPlan ?? balancedSignalPlan(network, node.id))
      : current;
  const propose = (next: NetworkSignalPlan) =>
    roads.propose(signalBatch(network, node.id, next), validSignalPlan(next), 'signals.invalid');
  const withPhase = (index: number, phase: NetworkSignalPhase) =>
    propose({ ...plan, phases: plan.phases.map((item, p) => (p === index ? phase : item)) });
  const approaches = signalApproaches(network, node.id);
  const roadLabel = (id: string) => {
    const road = approaches.find((approach) => approach.road.id === id)?.road;
    return road ? (road.name ?? t(`editor.class.${road.class}`)) : t('corner.road.unnamed');
  };
  /**
   * "King St left arrow", "Main St, all moves", "King St left arrow, Main St
   * straight on & right": the roads with a green in a phase, each with what it
   * may do (roads that may do the same are named together). A road with no
   * name goes by the side it comes from ("North & south, all moves"), so two
   * phases of nameless roads can be told apart.
   */
  const placeName = (roadId: string) => {
    const approach = approaches.find(({ road }) => road.id === roadId);
    return (
      approach?.road.name ??
      (approach ? t(`intersections.direction.${approach.direction}`) : t('corner.road.unnamed'))
    );
  };
  const phaseName = (phase: NetworkSignalPhase) =>
    phaseGroups(phase)
      .map((group) =>
        t(`signals.phase.${group.moves}`, {
          roads: [...new Set(group.roadIds.map(placeName))].join(t('signals.roads.and')),
          moves: group.movements
            .map((move) => t(`signals.move.${move}`))
            .join(t('signals.roads.and')),
        }),
      )
      .join(t('signals.phase.join'));
  const shown = Math.min(open, plan.phases.length - 1);

  return (
    <div className="roads-panel signals-panel">
      <fieldset disabled={roads.busy}>
        <legend className="sr-only">{t('tools.lights')}</legend>
        {!full && (
          <div className="chips">
            {(['balanced', 'main', 'left'] as const).map((preset) => (
              <button
                key={preset}
                className="chip"
                aria-pressed={sameSignalPlan(
                  current,
                  presetPlan(network, node.id, preset, current),
                )}
                onClick={() =>
                  preset === 'balanced'
                    ? roads.propose(signalBatch(network, node.id), true)
                    : propose(presetPlan(network, node.id, preset, plan))
                }
              >
                {t(`signals.preset.${preset}`)}
              </button>
            ))}
          </div>
        )}
        <p className="cycle-line">
          <span>{t('signals.cycle')}</span>
          <strong>{t('signals.seconds', { seconds: cycleSeconds(plan) })}</strong>
        </p>
        {/* The cycle to scale. The rows under it say the same in words and numbers. */}
        <div className="cycle-strip" aria-hidden="true">
          {plan.phases.map((phase, index) => (
            <span
              key={index}
              className="cycle-phase"
              data-open={(full && index === shown) || undefined}
              style={{ flexGrow: phase.greenS + phase.amberS + phase.allRedS }}
            >
              <i data-part="green" style={{ flexGrow: phase.greenS }}>
                {index + 1}
              </i>
              <i data-part="amber" style={{ flexGrow: phase.amberS }} />
              <i data-part="red" style={{ flexGrow: phase.allRedS }} />
            </span>
          ))}
        </div>
        <ol className="phases" aria-label={t('signals.phases')}>
          {plan.phases.map((phase, index) => {
            const expanded = full && index === shown;
            const head = (
              <>
                <span className="phase-number">{index + 1}</span>
                <span className="phase-name">{phaseName(phase)}</span>
                <span className="phase-timing">
                  {t('signals.timing', {
                    green: phase.greenS,
                    amber: phase.amberS,
                    red: phase.allRedS,
                  })}
                </span>
              </>
            );
            return (
              <li key={index} className="phase" data-open={expanded || undefined}>
                {full ? (
                  <button
                    className="phase-head"
                    aria-expanded={expanded}
                    aria-controls={expanded ? `${phaseId}-${index}` : undefined}
                    onClick={() => setOpen(index)}
                  >
                    {head}
                  </button>
                ) : (
                  <div className="phase-head">{head}</div>
                )}
                {expanded && (
                  <div className="phase-body" id={`${phaseId}-${index}`}>
                    <div className="phase-times">
                      {TIMINGS.map((key) => (
                        <div key={key}>
                          <span>{t(`signals.${key}`)}</span>
                          <Stepper
                            label={t(`signals.${key}`)}
                            value={t('signals.seconds', { seconds: phase[key] })}
                            lessOff={phase[key] <= timingLimits[key][0]}
                            moreOff={phase[key] >= timingLimits[key][1]}
                            big={5}
                            onStep={(count) =>
                              withPhase(index, {
                                ...phase,
                                [key]: stepTiming(phase[key], key, count),
                              })
                            }
                          />
                        </div>
                      ))}
                    </div>
                    {approaches.map(({ road, direction }) => {
                      const from = t('corner.approach', {
                        road: roadLabel(road.id),
                        direction: t(`intersections.direction.${direction}`),
                      });
                      return (
                        <div key={road.id} className="phase-from" role="group" aria-label={from}>
                          <span>{from}</span>
                          {MOVES.map((movement) => (
                            <button
                              key={movement}
                              className="lane-cell"
                              aria-label={t('lanes.cell', {
                                lane: from,
                                turn: t(`editor.turn.${movement}`),
                              })}
                              aria-pressed={phase.green.some(
                                (green) =>
                                  green.fromRoadId === road.id &&
                                  green.movements.includes(movement),
                              )}
                              onClick={() =>
                                withPhase(index, toggleMovement(phase, road.id, movement))
                              }
                            >
                              <HudIcon name={movement} />
                            </button>
                          ))}
                        </div>
                      );
                    })}
                    <div className="chips">
                      <button
                        className="chip"
                        disabled={index === 0}
                        onClick={() => {
                          propose(movePhase(plan, index, -1));
                          setOpen(index - 1);
                        }}
                      >
                        {t('signals.earlier')}
                      </button>
                      <button
                        className="chip"
                        disabled={index === plan.phases.length - 1}
                        onClick={() => {
                          propose(movePhase(plan, index, 1));
                          setOpen(index + 1);
                        }}
                      >
                        {t('signals.later')}
                      </button>
                      <button
                        className="chip"
                        disabled={plan.phases.length <= 2}
                        onClick={() =>
                          propose({ ...plan, phases: plan.phases.filter((_, p) => p !== index) })
                        }
                      >
                        {t('signals.remove')}
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
        {full && (
          <>
            <p className="card-note">{t('signals.protectedHint')}</p>
            <div className="chips">
              <button
                className="chip"
                onClick={() => {
                  propose({
                    ...plan,
                    phases: [...plan.phases, structuredClone(plan.phases.at(-1)!)],
                  });
                  setOpen(plan.phases.length);
                }}
              >
                {t('signals.add')}
              </button>
              {approaches.map(({ road, direction }) => (
                <button
                  key={road.id}
                  className="chip"
                  onClick={() => {
                    propose({ ...plan, phases: [protectedLeft(road.id), ...plan.phases] });
                    setOpen(0);
                  }}
                >
                  {t('signals.protected', {
                    road: t('corner.approach', {
                      road: roadLabel(road.id),
                      direction: t(`intersections.direction.${direction}`),
                    }),
                  })}
                </button>
              ))}
            </div>
          </>
        )}
      </fieldset>
    </div>
  );
}
