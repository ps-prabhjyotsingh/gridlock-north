// The HUD's own icons, drawn on the tools' 24-point grid so they don't depend
// on which symbols a device's fonts have.

const shapes = {
  pause: 'M7 5h3v14H7ZM14 5h3v14h-3Z',
  menu: 'M3.5 12a2 2 0 1 0 4 0a2 2 0 1 0-4 0M10 12a2 2 0 1 0 4 0a2 2 0 1 0-4 0M16.5 12a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
  undo: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  redo: 'm15 14 5-5-5-5m5 5H10a6 6 0 0 0 0 12h3',
  plus: 'M12 5v14M5 12h14',
  pin: 'M12 16v6M9 3h6l-1 6 3 4v3H7v-3l3-4Z',
  close: 'M6 6l12 12M18 6 6 18',
  minus: 'M5 12h14',
  // The ways a lane lets traffic go: a turn to the left, straight on, a turn to the right.
  left: 'M17 20v-8a3 3 0 0 0-3-3H6m4-4L6 9l4 4',
  through: 'M12 20V5m-5 5 5-5 5 5',
  right: 'M7 20v-8a3 3 0 0 1 3-3h8m-4-4 4 4-4 4',
} as const;

/** Filled shapes; the rest are drawn as lines. */
const filled: ReadonlySet<keyof typeof shapes> = new Set(['pause', 'menu']);

export function HudIcon({ name }: { name: keyof typeof shapes }) {
  return (
    <svg
      className="hud-icon"
      viewBox="0 0 24 24"
      fill={filled.has(name) ? 'currentColor' : 'none'}
      stroke={filled.has(name) ? 'none' : 'currentColor'}
      aria-hidden="true"
      focusable="false"
    >
      <path d={shapes[name]} />
    </svg>
  );
}
