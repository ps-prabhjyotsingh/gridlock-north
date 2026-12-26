import {
  editorDragThreshold,
  editorHoverDelayMs,
  editorLongPressMs,
  editorPanStep,
} from './design-tokens';

// The theme values JavaScript needs. Everything the stylesheets need is in
// design-tokens.css as custom properties (`--color-ink`, `--space-md`, …),
// generated from the Street Level design tokens in
// docs/design/handoff/01-tokens.json, so it costs no JavaScript. The map's own
// palette is in map-tokens.ts, which loads with the map.

export const tokens = {
  editor: {
    /** The smallest touch target, and how close a tap must be to hit something. A test keeps it equal to the design's `size.touchTarget`. */
    touchTargetPoints: 44,
    dragThresholdPoints: editorDragThreshold,
    highlightWidthPoints: 4,
    nodeRadiusPoints: 10,
    ghostWidthPoints: 3,
    /** B15: a touch held this long opens more options; a mouse resting this long shows a tooltip. */
    longPressMs: editorLongPressMs,
    hoverDelayMs: editorHoverDelayMs,
    /** B15: how far one arrow-key press pans, in points (Shift pans four times as far). */
    panStepPoints: editorPanStep,
  },
} as const;
