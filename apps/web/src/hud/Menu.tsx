import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { formatClock } from '../clock';
import { t } from '../i18n';
import { HudIcon } from './icons';
import { useDismiss } from './use-dismiss';

/**
 * The ⋯ menu (03-components.md › Menu): the traffic colours switch, Redo (the
 * only way to it on a phone, besides holding Undo) and Rewind. Hints,
 * settings, help and "Quit to map" join it as they are built.
 */
export function Menu({
  disabled,
  traffic,
  onTraffic,
  canRedo,
  onRedo,
  startTimeS,
  onRewind,
}: {
  disabled: boolean;
  traffic: boolean;
  onTraffic: () => void;
  canRedo: boolean;
  onRedo: () => void;
  /** The time a rewind goes back to; null while nothing is loaded. */
  startTimeS: number | null;
  onRewind: () => void;
}) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const holder = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, holder);
  /**
   * A row was chosen: the menu closes and focus goes back to its button
   * before the row acts, so a dialog the row opens (Rewind's question) finds
   * the button focused and gives focus back to it when it closes.
   */
  const choose = (act: () => void) => () => {
    close();
    holder.current?.querySelector<HTMLElement>('[aria-expanded]')?.focus();
    act();
  };
  // Opening the menu moves focus into it.
  useEffect(() => {
    if (open) list.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  }, [open]);
  return (
    <div className="hud-menu" ref={holder}>
      <button
        className="hud-chip menu-button"
        disabled={disabled}
        aria-expanded={open}
        aria-controls={listId}
        aria-label={t('hud.menu')}
        onClick={() => setOpen((shown) => !shown)}
      >
        <HudIcon name="menu" />
      </button>
      {open && (
        <div className="menu-list" id={listId} role="group" aria-label={t('hud.menu')} ref={list}>
          <button role="switch" aria-checked={traffic} onClick={onTraffic}>
            <span>{t('menu.trafficColours')}</span>
            <span className="switch-track" aria-hidden="true">
              <span />
            </span>
          </button>
          <button disabled={!canRedo} onClick={choose(onRedo)}>
            {t(canRedo ? 'bar.redo' : 'menu.redoNothing')}
          </button>
          <button disabled={startTimeS === null} onClick={choose(onRewind)}>
            {t('menu.rewind', { time: startTimeS === null ? '' : formatClock(startTimeS) })}
          </button>
        </div>
      )}
    </div>
  );
}
