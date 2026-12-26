import { useEffect, useRef } from 'react';
import { t } from '../i18n/play';
import { actionLabels, moreActions, planAction, type MorePlan } from './more-options';
import type { EditorMap, Selection } from './selection';

/**
 * The more-options menu (B15, decision 69), at the point of a long press or
 * right-click on the map. Loaded lazily: its edits come from the sim's
 * control presets, which stay out of the entry chunk.
 */
export function MoreMenu({
  map,
  item,
  at,
  area,
  onChoose,
  onClose,
}: {
  map: EditorMap;
  item: Selection;
  /** Where it opened, in points from the map's top-left corner. */
  at: { x: number; y: number };
  /** The map area's size, so the menu opens toward its middle and stays on screen. */
  area: { width: number; height: number };
  onChoose: (plan: MorePlan) => void;
  onClose: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const actions = moreActions(map, item);

  useEffect(() => {
    menu.current?.querySelector('button')?.focus();
    const outside = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node)) onClose();
    };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [onClose]);

  if (actions.length === 0) return null;
  // Open toward the middle of the map, so the menu stays on screen.
  const style = {
    ...(at.x < area.width / 2 ? { left: at.x } : { right: area.width - at.x }),
    ...(at.y < area.height / 2 ? { top: at.y } : { bottom: area.height - at.y }),
  };
  const items = () => [...(menu.current?.querySelectorAll('button') ?? [])];
  return (
    <div
      ref={menu}
      className="more-menu"
      role="menu"
      aria-label={t('more.label')}
      style={style}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          // The menu's own Escape: don't let it reach App's, which would also
          // put the open tool down (Codex, !66).
          event.preventDefault();
          event.stopPropagation();
          onClose();
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          const buttons = items();
          const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
          const step = event.key === 'ArrowDown' ? 1 : -1;
          buttons[(index + step + buttons.length) % buttons.length]?.focus();
        }
      }}
    >
      {actions.map((action) => (
        <button
          key={action}
          role="menuitem"
          onClick={() => {
            const plan = planAction(map, item, action);
            onClose();
            if (plan) onChoose(plan);
          }}
        >
          {t(actionLabels[action])}
        </button>
      ))}
    </div>
  );
}
