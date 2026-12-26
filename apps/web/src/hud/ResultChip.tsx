import { useEffect, useRef, useState } from 'react';
import { formatClock } from '../clock';
import type { EditorMap } from '../editor/selection';
import { junctionName } from '../editor/why';
import { t } from '../i18n/play';
import { motion } from '../theme/design-tokens';
import { FEW_TRIPS, type ChipState } from './compare-runs';

/** Mean seconds through a junction as minutes and seconds: "2:40". */
export function tripTime(seconds: number): string {
  const whole = Math.round(seconds);
  return t('chip.time', {
    minutes: Math.floor(whole / 60),
    seconds: String(whole % 60).padStart(2, '0'),
  });
}

export interface ChipWords {
  kind: ChipState['kind'];
  /** The state's colour: good, alarm, warn, or plain ink and grey. */
  tone: 'good' | 'alarm' | 'warn' | 'ink' | 'muted';
  icon: string;
  title: string;
  body: string | null;
  /** The action the chip offers, if any. */
  action: 'replay' | 'undo' | null;
}

/** The chip's words for a state (03-components.md › Result chip; 06-copy.json `chip.*`). */
export function chipWords(state: ChipState, map: EditorMap | null, startS: number): ChipWords {
  const start = formatClock(startS);
  if (state.kind === 'first') {
    return {
      kind: 'first',
      tone: 'ink',
      icon: t('chip.icon.first'),
      title: t('chip.first.title'),
      body: t('chip.first.body', { start }),
      action: 'replay',
    };
  }
  const junction = map ? junctionName(map, state.node, t('chip.junction')) : t('chip.junction');
  if (state.kind === 'changed') {
    return {
      kind: 'changed',
      tone: 'warn',
      icon: t('chip.icon.changed'),
      title: t('chip.changed.title', { junction }),
      body: t('chip.changed.body', { start }),
      action: 'replay',
    };
  }
  if (state.kind === 'few') {
    return {
      kind: 'few',
      tone: 'muted',
      icon: t('chip.icon.few'),
      title: t('chip.few.title'),
      body: t('chip.few.body', { count: state.trips, junction, needed: FEW_TRIPS }),
      action: null,
    };
  }
  const before = tripTime(state.beforeS);
  const after = tripTime(state.afterS);
  const now = formatClock(startS + state.minutes * 60);
  // Ended early (03-components.md): the comparison's icon with an ink border,
  // and a sub line saying where it stops.
  const tone = state.cutoff
    ? 'ink'
    : state.kind === 'better'
      ? 'good'
      : state.kind === 'worse'
        ? 'alarm'
        : 'muted';
  return {
    kind: state.kind,
    tone,
    icon: t(`chip.icon.${state.kind}`),
    title: t(`chip.${state.kind}.title`, { junction, before, after }),
    body:
      state.cutoff === 'rewound'
        ? t('chip.ended.body', { time: now })
        : state.cutoff === 'edited'
          ? t('chip.edited.body', { time: now })
          : t('chip.window', { start, now }),
    // Undo only while it would undo this junction's edit: after any other edit
    // it would undo that one instead (Codex, !130).
    action: state.kind === 'worse' && state.undoable ? 'undo' : null,
  };
}

/**
 * The result chip, top-centre under the HUD (03-components.md › Result
 * chip): one at a time, replacing itself. It holds for 8 s, then shrinks to
 * an icon pill in the same place that opens it again. A screen reader hears
 * its title when its state changes, not at every minute's new figures.
 */
export function ResultChip({
  state,
  map,
  startS,
  onReplay,
  onUndo,
}: {
  state: ChipState;
  map: EditorMap | null;
  startS: number;
  onReplay: () => void;
  onUndo: () => void;
}) {
  const words = chipWords(state, map, startS);
  // A new state (or the same state for another junction, or the comparison
  // stopping short) opens the chip again and is announced.
  const cutoff = 'cutoff' in state ? state.cutoff : null;
  const identity = `${state.kind}:${'node' in state ? state.node : ''}:${cutoff ?? ''}`;
  const [open, setOpen] = useState(true);
  const [heard, setHeard] = useState('');
  const slot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setOpen(true);
    // Its title, and when it stops short, why: once per state; figures update quietly.
    setHeard(cutoff && words.body ? `${words.title}. ${words.body}` : words.title);
  }, [identity]);
  useEffect(() => {
    if (!open) return;
    // It shrinks after the hold, but not from under a keyboard's focus: then
    // it waits for the focus to leave.
    const shrink = () => {
      if (slot.current?.contains(document.activeElement)) timer = setTimeout(shrink, 1000);
      else setOpen(false);
    };
    let timer = setTimeout(shrink, motion.duration.chipHold);
    return () => clearTimeout(timer);
  }, [open, identity]);
  return (
    <div className="result-chip-slot" ref={slot} data-tone={words.tone} data-kind={words.kind}>
      <span className="sr-only" role="status">
        {heard}
      </span>
      {open ? (
        <div className="result-chip">
          <button
            className="result-chip-disc"
            aria-label={t('chip.collapse')}
            onClick={() => setOpen(false)}
          >
            <span aria-hidden="true">{words.icon}</span>
          </button>
          <div className="result-chip-text">
            <strong>{words.title}</strong>
            {words.body && <span>{words.body}</span>}
            {words.action && (
              <span className="result-chip-actions">
                {words.action === 'replay' ? (
                  <>
                    <button className="result-chip-action" onClick={onReplay}>
                      {t(words.kind === 'first' ? 'chip.first.replay' : 'chip.changed.replay')}
                    </button>
                    {words.kind === 'first' && (
                      <button className="result-chip-later" onClick={() => setOpen(false)}>
                        {t('chip.first.later')}
                      </button>
                    )}
                  </>
                ) : (
                  <button className="result-chip-action" onClick={onUndo}>
                    {t('chip.worse.undo')}
                  </button>
                )}
              </span>
            )}
          </div>
        </div>
      ) : (
        <button
          className="result-chip-pill"
          aria-label={t('chip.expand', { title: words.title })}
          onClick={() => setOpen(true)}
        >
          <span aria-hidden="true">{words.icon}</span>
        </button>
      )}
    </div>
  );
}
