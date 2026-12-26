// Generated from docs/design/handoff/01-tokens.json by scripts/sync-design-tokens.mjs.
// Do not edit by hand: change the handoff file and run `pnpm --filter @gridlock/web tokens`.

/** Interface colours. They do not change at night. */
export const uiColor = {
  ink: '#22212B',
  surface: '#FFFDF7',
  surfaceWarm: '#F1E7CF',
  textMuted: '#5E5A6B',
  textFaint: '#706C7C',
  divider: '#EEE6D2',
  borderSoft: '#DCD3C2',
  disabled: '#B7B3A8',
  accent: '#2E64E0',
  accentTint: '#EEF3FF',
  accentRing: '#B9CCF7',
  good: '#1E7F4F',
  goodBright: '#2EA36B',
  alarm: '#C93A2E',
  alarmTint: '#FBE7E4',
  alarmInk: '#8E2219',
  warn: '#966A10',
  warnBright: '#F2A93B',
  star: '#D9A21E',
  starOff: '#CFC6B0',
  meterTrack: '#EEE6D2',
  gusYellow: '#F2C14E',
  onColor: '#FFFFFF',
  scrim: 'rgba(34,33,43,0.45)',
  loadingVeil: 'rgba(228,225,212,0.86)',
} as const;

/** Spacing steps, points. */
export const space = {
  '2xs': 2,
  xs: 4,
  sm: 6,
  md: 8,
  lg: 10,
  xl: 12,
  '2xl': 16,
  '3xl': 24,
} as const;

/** Corner radii, points. */
export const radius = {
  sm: 6,
  md: 12,
  lg: 16,
  card: 20,
  sheet: 26,
  bubble: [20, 20, 20, 6],
  pill: 999,
} as const;

/** Border widths, points; borders are ink. */
export const border = { hairline: 1, control: 2, container: 2.5 } as const;

/** Hard offset shadows in ink, no blur. */
export const elevation = {
  chip: '0 3px 0 #22212B',
  card: '0 4px 0 #22212B',
  sheet: '0 5px 0 #22212B',
  dialog: '0 5px 0 #22212B',
} as const;

/** Font families and text styles; sizes in points. */
export const typography = {
  family: {
    display: 'Fredoka, system-ui, -apple-system, "Segoe UI", sans-serif',
    body: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    mono: 'ui-monospace, "SF Mono", Menlo, monospace',
  },
  styles: {
    cardTitle: { family: 'display', size: 22, weight: 600, lineHeight: 1.15 },
    sheetTitle: { family: 'display', size: 20, weight: 600, lineHeight: 1.2 },
    hudValue: { family: 'display', size: 16, weight: 600, lineHeight: 1, desktopSize: 17 },
    button: { family: 'display', size: 16, weight: 600, lineHeight: 1, smallSize: 14 },
    chipTitle: { family: 'display', size: 16, weight: 600, lineHeight: 1.2 },
    bubble: { family: 'body', size: 16, weight: 500, lineHeight: 1.32, desktopSize: 17 },
    body: { family: 'body', size: 15, weight: 400, lineHeight: 1.4 },
    small: { family: 'body', size: 14, weight: 400, lineHeight: 1.4 },
    caption: { family: 'body', size: 13, weight: 400, lineHeight: 1.4 },
    capsLabel: {
      family: 'body',
      size: 11,
      weight: 700,
      lineHeight: 1.2,
      letterSpacing: 1,
      transform: 'uppercase',
    },
    keyHint: { family: 'mono', size: 11, weight: 600, lineHeight: 1, opacity: 0.55 },
    mapStreetLabel: { family: 'body', size: 11, weight: 700, letterSpacing: 0.2 },
  },
} as const;

/** Durations in milliseconds, and easings. */
export const motion = {
  duration: {
    instant: 0,
    micro: 120,
    chip: 160,
    panel: 180,
    sheet: 220,
    gusHop: 240,
    mapFly: 600,
    toastHold: 4000,
    chipHold: 8000,
  },
  easing: {
    standard: 'cubic-bezier(.2,.8,.2,1)',
    exit: 'cubic-bezier(.4,0,1,1)',
    linear: 'linear',
  },
} as const;

/** Component sizes, points. */
export const size = {
  touchTarget: 44,
  hudChip: { phone: 44, desktop: 48 },
  speedButton: { w: 44, h: 44 },
  bar: { phone: 60, desktop: 62 },
  buildButton: { phone: 46, desktop: 50 },
  iconButton: { phone: 46, desktop: 50 },
  gusButton: { phone: 62, desktop: 76 },
  toolTile: { phone: [null, 56], desktop: [74, 66] },
  panelWidth: { desk: 420, deskS: 380, landscape: 340 },
  sheetMaxHeight: { phone: 720, tablet: 760 },
  tabletSheetWidth: 560,
  chipWidth: { phone: 340, landscape: 380, tablet: 440, desktop: 440 },
  meter: { phone: [52, 12], desktop: [110, 14] },
  dialogWidth: 340,
  emoteBubble: { min: 22, max: 26 },
  pin: 30,
} as const;

// Editing thresholds: points, milliseconds and metres.
export const editorDragThreshold = 6;
export const editorLongPressMs = 500;
export const editorHoverDelayMs = 500;
export const editorPanStep = 80;
export const editorPanStepShiftMultiplier = 4;
export const editorSnapRadius = 22;
export const editorOvershootTrimM = 20;
export const editorMinRoadM = 10;
