import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { RunStatusEvent } from '@gridlock/contracts';
import { formatClock } from '../clock';
import { t, type FirstKey } from '../i18n';
import { HudIcon } from './icons';
import {
  dollars,
  goalFigure,
  goalInView,
  goalsMet,
  meterPercent,
  meterState,
  moneyShort,
  starText,
  type LevelInfo,
  type MeterState,
} from './run-view';
import { useDismiss } from './use-dismiss';

// The run in the HUD (C15): chips for the goal stars (with the goal list), the
// gridlock meter, the money and the clock; the gridlock banners; the brief
// before a level, the result after it, and the rewind question. Strings come
// from the translation file; colours and sizes from the theme.

/** A level's own strings are looked up by the keys its scenario names; they are first-screen strings (the brief). */
const text = (key: string): string => t(key as FirstKey);

function GoalRows({ level, run }: { level: LevelInfo; run: RunStatusEvent | null }) {
  return (
    <ol className="goal-rows">
      {level.goals.map((goal) => {
        const progress = run?.goals.find((entry) => entry.id === goal.id);
        const figure = goalFigure(goal, progress);
        return (
          <li key={goal.id} data-met={progress?.met ?? false}>
            <span className="goal-mark" aria-hidden="true">
              {starText(progress?.met ? 1 : 0, 1)}
            </span>
            <span className="goal-text">
              {text(goal.labelKey)}
              {run && (
                <small>
                  {t(progress?.met ? 'goals.met' : 'goals.notMet')}
                  {figure ? t('goals.figure', { figure: t(figure.key, figure.params) }) : ''}
                </small>
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** The goal stars chip: a button that opens the list of goals. A map without goals has no chip. */
export function Stars({ level, run }: { level: LevelInfo | null; run: RunStatusEvent | null }) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const holder = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, holder);
  const inView = level && goalInView(level, run);
  if (!level || !inView) return null;
  const total = level.goals.length;
  // Once the run has ended, the stars it earned: none for a town lost to gridlock.
  const met = run ? (run.ended ? run.ended.stars : goalsMet(run)) : 0;
  return (
    <div className="goals" ref={holder}>
      <button
        className="hud-chip stars-button"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={t('goals.show', { count: met, total })}
        onClick={() => setOpen((shown) => !shown)}
      >
        {/* Until the run reports, a dash: there are no stars to show yet (04-screens.md › Loading). */}
        <span className={run ? 'stars' : 'chip-pending'} aria-hidden="true">
          {run ? starText(met, total) : t('hud.clock.pending')}
        </span>
        <span className="goal-now" aria-hidden="true">
          {t('hud.goal', { number: inView.number, goal: text(inView.goal.labelKey) })}
        </span>
      </button>
      {open && (
        <div className="goal-list" id={listId} role="region" aria-label={t('goals.list')}>
          <GoalRows level={level} run={run} />
        </div>
      )}
    </div>
  );
}

/** The gridlock chip: the meter's fill and colour, and on wide screens its name and percentage. */
export function GridlockMeter({ run }: { run: RunStatusEvent | null }) {
  const percent = run ? meterPercent(run.gridlock) : 0;
  const state = run ? meterState(run.gridlock) : 'good';
  return (
    <div className="hud-chip gridlock-chip" data-state={state}>
      <span className="chip-label">{t('hud.gridlock.label')}</span>
      {run ? (
        <div
          className="gridlock-meter"
          role="meter"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-label={t('hud.gridlock.value', { percent })}
          data-state={state}
        >
          <div className="gridlock-fill" style={{ width: `${percent}%` }} />
          <div className="gridlock-half" aria-hidden="true" />
        </div>
      ) : null}
      {/* Until the run reports, a dash in place of the meter, at every size. */}
      <strong className={run ? 'chip-value' : 'chip-pending'} aria-hidden="true">
        {run ? t('hud.gridlock.percent', { percent }) : t('hud.clock.pending')}
      </strong>
    </div>
  );
}

/** The money chip: in full on wide screens, "$2.4M" on narrow ones. A run without a budget has no chip. */
export function Money({ run }: { run: RunStatusEvent | null }) {
  if (run && run.money === undefined) return null;
  const short = run?.money === undefined ? null : moneyShort(run.money);
  const tiny = run?.money === undefined ? null : moneyShort(run.money, true);
  return (
    <div className="hud-chip money-chip">
      {/* What a screen reader hears, whichever form is on screen: the name and the full amount. */}
      <span className="sr-only">
        {run?.money === undefined
          ? t('hud.money.label')
          : t('hud.money.announce', { amount: dollars(run.money) })}
      </span>
      <strong data-money={run?.money} aria-hidden="true">
        {run?.money === undefined || !short || !tiny ? (
          t('hud.money.pending')
        ) : (
          <>
            <span className="money-full">
              {t('hud.money.short', { amount: dollars(run.money) })}
            </span>
            <span className="money-short">{t(short.key, short.params)}</span>
            <span className="money-tiny">{t(tiny.key, tiny.params)}</span>
          </>
        )}
      </strong>
    </div>
  );
}

/** The clock chip: the time of day; red, with the pause mark, while the game is paused. */
export function Clock({ clockS, paused }: { clockS: number | null; paused: boolean }) {
  return (
    <div className="hud-chip clock" data-paused={paused || undefined}>
      <span className="sr-only">{t(paused ? 'hud.clock.pausedLabel' : 'clock.label')}</span>
      {paused && <HudIcon name="pause" />}
      <strong data-clock-s={clockS ?? undefined}>
        {clockS === null ? t('hud.clock.pending') : formatClock(clockS)}
      </strong>
    </div>
  );
}

/** A warning over the map when gridlock reaches half, and again near full. */
export function GridlockBanner({ run }: { run: RunStatusEvent | null }) {
  const state: MeterState = run && !run.ended ? meterState(run.gridlock) : 'good';
  const [dismissed, setDismissed] = useState<MeterState>('good');
  // A banner put away comes back when things get worse, or after they got better.
  useEffect(() => {
    if (state === 'good') setDismissed('good');
  }, [state]);
  if (state === 'good') return null;
  const hidden = dismissed === state || (dismissed === 'alarm' && state === 'warn');
  const name = state === 'alarm' ? 'gridlockNear' : 'gridlockHalf';
  return (
    <>
      {/* Near full, the map's edge glows whether or not the banner was put away. */}
      {state === 'alarm' && <div className="gridlock-edge" aria-hidden="true" />}
      {!hidden && (
        <div className="run-banner" role="status" data-state={state}>
          <span className="banner-disc" aria-hidden="true">
            {t('banner.mark')}
          </span>
          <div>
            <strong>{t(`banner.${name}.title`)}</strong>
            <span>{t(`banner.${name}.body`)}</span>
          </div>
          <button onClick={() => setDismissed(state)}>{t('banner.dismiss')}</button>
        </div>
      )}
    </>
  );
}

/**
 * A dialog over the game. While it is up, everything behind it is out of
 * reach (no focus, no presses, hidden from screen readers), so Tab stays
 * inside it; focus starts on its main button and goes back, when it closes,
 * to where it was. Escape is the dialog's own, never the panel's behind it.
 */
function Dialog({
  title,
  children,
  actions,
  small = false,
  onEscape,
}: {
  title: string;
  children: React.ReactNode;
  actions: React.ReactNode;
  /** The handoff's 340-point question, not the wider brief. */
  small?: boolean;
  /** What Escape does; without it, Escape does nothing here. */
  onEscape?: () => void;
}) {
  const titleId = useId();
  const scrim = useRef<HTMLDivElement>(null);
  /** What had focus before the dialog took it. */
  const before = useRef<Element | null>(null);
  useEffect(() => {
    const node = scrim.current!;
    // Not when the effect runs a second time (React's strict mode) with focus already inside.
    if (!node.contains(document.activeElement)) before.current = document.activeElement;
    const behind = [...(node.parentElement?.children ?? [])].filter(
      (other): other is HTMLElement =>
        other !== node && other instanceof HTMLElement && !other.inert,
    );
    for (const other of behind) other.inert = true;
    node.querySelector<HTMLButtonElement>('button[data-primary]')?.focus();
    return () => {
      for (const other of behind) other.inert = false;
      const back = before.current;
      if (back instanceof HTMLElement && back.isConnected) back.focus();
    };
  }, []);
  useEffect(() => {
    // Capture: before the app's own key handling on the window. A list open
    // under the dialog (the goals) was listening first and takes the press.
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopImmediatePropagation();
      onEscape?.();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onEscape]);
  return (
    <div className="run-scrim" ref={scrim}>
      <div
        className="run-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-small={small || undefined}
      >
        <h2 id={titleId}>{title}</h2>
        {children}
        <div className="run-actions">{actions}</div>
      </div>
    </div>
  );
}

/**
 * Before a level starts: what it is, its goals and its money. When the
 * player's saved roads have been brought back (`restored`), it says so, shows
 * the money left rather than the level's budget, and offers to start over.
 */
export function Brief({
  level,
  money,
  restored = false,
  onStart,
  onStartOver,
}: {
  level: LevelInfo;
  /** The money left now, once the run has reported it. */
  money?: number | undefined;
  restored?: boolean;
  onStart: () => void;
  onStartOver?: () => void;
}) {
  const amount = restored ? (money ?? level.budget) : level.budget;
  return (
    <Dialog
      title={text(level.titleKey)}
      actions={
        <>
          {restored && onStartOver && <button onClick={onStartOver}>{t('toast.startOver')}</button>}
          <button data-primary className="primary" onClick={onStart}>
            {t('brief.start')}
          </button>
        </>
      }
    >
      <p>{text(level.briefKey)}</p>
      <h3>{t('brief.goals')}</h3>
      <GoalRows level={level} run={null} />
      {restored && <p>{t('brief.restored')}</p>}
      {amount !== undefined && (
        <p>{t(restored ? 'brief.budgetLeft' : 'brief.budget', { amount: dollars(amount) })}</p>
      )}
      {/* How to play, in three steps (the front page opens here: a player's first screen). */}
      <h3>{t('brief.how')}</h3>
      <ol className="brief-how">
        <li>{t('brief.how.watch')}</li>
        <li>{t('brief.how.build')}</li>
        <li>{t('brief.how.win')}</li>
      </ol>
    </Dialog>
  );
}

/** After a run ends: the stars or the loss, each goal, and the way to try again. */
export function Result({
  level,
  run,
  clockS,
  onAgain,
  onLook,
}: {
  level: LevelInfo;
  run: RunStatusEvent;
  clockS: number | null;
  onAgain: () => void;
  onLook: () => void;
}) {
  const ended = run.ended!;
  const total = level.goals.length;
  const lost = ended.reason === 'gridlock';
  return (
    <Dialog
      title={t(lost ? 'result.gridlock.title' : 'result.finished.title')}
      onEscape={onLook}
      actions={
        <>
          <button onClick={onLook}>{t('result.look')}</button>
          <button data-primary className="primary" onClick={onAgain}>
            {t('result.again')}
          </button>
        </>
      }
    >
      {!lost && (
        <p
          className="result-stars"
          role="img"
          aria-label={t('goals.count', { count: ended.stars, total })}
        >
          {starText(ended.stars, total)}
        </p>
      )}
      <p>
        {lost
          ? t('result.gridlock.body', { time: clockS === null ? '' : formatClock(clockS) })
          : t('result.finished.body', { count: ended.stars, total })}
      </p>
      {!lost && <GoalRows level={level} run={run} />}
      <p className="run-tip">{t('result.againHint')}</p>
    </Dialog>
  );
}

/** While the player looks at the town after a run: it is over, and how to go again. */
export function RunOverBar({ onAgain }: { onAgain: () => void }) {
  return (
    <div className="run-banner" role="status" data-state="over">
      <div>
        <strong>{t('result.over')}</strong>
      </div>
      <button className="primary" onClick={onAgain}>
        {t('result.again')}
      </button>
    </div>
  );
}

/** "Start the rush over?": the game waits, paused, for the answer. Escape keeps playing. */
export function RewindDialog({
  startTimeS,
  onKeep,
  onRewind,
}: {
  startTimeS: number;
  onKeep: () => void;
  onRewind: () => void;
}) {
  return (
    <Dialog
      small
      title={t('rewind.title')}
      onEscape={onKeep}
      actions={
        <>
          <button data-primary onClick={onKeep}>
            {t('rewind.keep')}
          </button>
          <button className="danger" onClick={onRewind}>
            {t('rewind.confirm')}
          </button>
        </>
      }
    >
      <p>{t('rewind.body', { time: formatClock(startTimeS) })}</p>
    </Dialog>
  );
}

/**
 * "Start over?": the saved town is thrown away for good, so it asks first.
 * Keeping it is the first choice and what Escape does. A level also gets its
 * money back; the demo town has none.
 */
export function StartOverDialog({
  level,
  onKeep,
  onStartOver,
}: {
  level: boolean;
  onKeep: () => void;
  onStartOver: () => void;
}) {
  return (
    <Dialog
      small
      title={t('startOver.title')}
      onEscape={onKeep}
      actions={
        <>
          <button data-primary onClick={onKeep}>
            {t('startOver.keep')}
          </button>
          <button className="danger" onClick={onStartOver}>
            {t('toast.startOver')}
          </button>
        </>
      }
    >
      <p>{t(level ? 'startOver.body.level' : 'startOver.body.town')}</p>
    </Dialog>
  );
}
