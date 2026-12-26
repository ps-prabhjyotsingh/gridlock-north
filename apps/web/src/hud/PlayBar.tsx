import { useRef } from 'react';
import type { SimSpeed } from '@gridlock/contracts';
import { t } from '../i18n';
import { tokens } from '../theme/tokens';
import { HudIcon } from './icons';

// The play bar (03-components.md): the speeds as one segmented control, Build,
// then Undo and Redo. It floats at the bottom of the map.

/**
 * A touch held on Undo redoes (05-interactions.md): on phones the bar has no
 * Redo button. The click that ends the hold is swallowed.
 */
function useHold(action: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const held = useRef(false);
  const clear = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  };
  return {
    onPointerDown: (event: React.PointerEvent) => {
      held.current = false;
      if (event.pointerType === 'mouse') return;
      clear();
      timer.current = setTimeout(() => {
        held.current = true;
        action();
      }, tokens.editor.longPressMs);
    },
    onPointerUp: clear,
    onPointerLeave: clear,
    onPointerCancel: clear,
    onContextMenu: (event: React.MouseEvent) => event.preventDefault(),
    /** True once for the click that follows a hold. */
    swallow: () => {
      const was = held.current;
      held.current = false;
      return was;
    },
  };
}

export function PlayBar({
  speed,
  timeOff,
  onSpeed,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  building,
  buildOff,
  onBuild,
  buildRef,
  trayId,
}: {
  speed: SimSpeed;
  /** No time controls: nothing loaded yet, the benchmark, or a run that has ended. */
  timeOff: boolean;
  onSpeed: (speed: SimSpeed) => void;
  /** Build is open: the button reads "Done". */
  building: boolean;
  /** No building: nothing loaded yet, the benchmark, or a run that has ended. */
  buildOff: boolean;
  onBuild: () => void;
  /** The Build button, for the app to put focus back on when the tray closes. */
  buildRef?: React.Ref<HTMLButtonElement>;
  /** The tray Build opens, while it is there. */
  trayId?: string;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
}) {
  const { swallow, ...hold } = useHold(() => {
    if (canRedo) onRedo();
  });
  return (
    <div className="play-bar">
      <div className="time-controls" role="group" aria-label={t('time.label')}>
        <button
          className="speed"
          data-speed={0}
          disabled={timeOff}
          aria-pressed={speed === 0}
          onClick={() => onSpeed(0)}
          aria-label={t('time.pause')}
        >
          <HudIcon name="pause" />
        </button>
        {([1, 2, 4] as const).map((value) => (
          <button
            key={value}
            className="speed"
            data-speed={value}
            disabled={timeOff}
            aria-pressed={speed === value}
            onClick={() => onSpeed(value)}
            aria-label={t('time.speedLabel', { speed: value })}
          >
            {t('time.speed', { speed: value })}
          </button>
        ))}
      </div>
      {/* Build opens the tray of tools above the bar and pauses the game; it then reads "Done". */}
      <button
        ref={buildRef}
        className={building ? 'build-button' : 'build-button primary'}
        disabled={buildOff}
        aria-expanded={building}
        aria-controls={building ? trayId : undefined}
        data-open={building || undefined}
        onClick={onBuild}
      >
        {building ? (
          <>
            <span className="build-short">{t('bar.done')}</span>
            <span className="build-long">{t('bar.doneDesktop')}</span>
          </>
        ) : (
          <>
            <HudIcon name="plus" />
            <span>{t('bar.build')}</span>
          </>
        )}
        <kbd className="tool-key" aria-hidden="true">
          {t('bar.buildKey')}
        </kbd>
      </button>
      <div className="history" role="group" aria-label={t('history.label')}>
        <button
          className="icon-button"
          disabled={!canUndo && !canRedo}
          aria-disabled={!canUndo}
          aria-label={t('bar.undo')}
          title={t(canUndo ? 'bar.undo' : 'bar.undoNothing')}
          onClick={() => {
            if (!swallow() && canUndo) onUndo();
          }}
          {...hold}
        >
          <HudIcon name="undo" />
        </button>
        <button
          className="icon-button redo"
          disabled={!canRedo}
          aria-label={t('bar.redo')}
          title={t('bar.redo')}
          onClick={onRedo}
        >
          <HudIcon name="redo" />
        </button>
      </div>
    </div>
  );
}
