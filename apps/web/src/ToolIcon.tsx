import type { FirstKey } from './i18n';

/** The Build tray's seven tools, in its order: their number keys are 1 to 7. */
export const toolNames = [
  'roads',
  'lanes',
  'intersections',
  'signals',
  'zones',
  'crossings',
  'rules',
] as const;
export type Tool = (typeof toolNames)[number];

/** The tools that are built; the rest are shown, and off, until they are. */
export const builtTools = ['roads', 'lanes', 'intersections', 'signals'] as const;

/**
 * Each tool's name on its tile and its panel, by the design's copy keys
 * (06-copy.json). First-screen strings: the tray's tiles are in the first download.
 */
export const toolLabel: Record<Tool, FirstKey> = {
  roads: 'tools.roads',
  lanes: 'tools.lanes',
  intersections: 'tools.junctions',
  signals: 'tools.lights',
  zones: 'tools.zones',
  crossings: 'tools.crossings',
  rules: 'tools.rules',
};

const paths: Record<Tool, string> = {
  roads: 'M5 2 3 22M19 2l2 20M12 2v4m0 4v4m0 4v4',
  lanes: 'M3 22V2m18 20V2M8 20V7m-3 3 3-3 3 3m5 10V7m-3 3 3-3 3 3',
  intersections: 'M8 2v6H2m20 0h-6V2M2 16h6v6m8 0v-6h6',
  signals: 'M8 2h8v16H8ZM12 18v4M11 6h2m-2 4h2m-2 4h2',
  zones: 'M3 3h7v7H3ZM14 3h7v7h-7ZM3 14h7v7H3ZM14 14h7v7h-7Z',
  crossings: 'M2 6h20M2 18h20M5 9v6m4.5-6v6M14 9v6m4.5-6v6',
  rules: 'M9 3H5v19h14V3h-4M9 2h6v4H9ZM8 11l2 2 5-4m-7 8h8',
};

export function ToolIcon({ tool }: { tool: Tool }) {
  return (
    <svg
      className="tool-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      aria-hidden="true"
      focusable="false"
    >
      <path d={paths[tool]} />
    </svg>
  );
}
