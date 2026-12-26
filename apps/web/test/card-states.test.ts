import { AgentKind, type InspectedNode, type LaneGraph } from '@gridlock/contracts';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ContextPanel } from '../src/editor/ContextPanel';
import { presets } from '../src/editor/roads';
import type { EditorMap, Selection } from '../src/editor/selection';
import type { RoadsController } from '../src/editor/use-roads';
import { t } from '../src/i18n/play';

// Card states (B27; 03-components.md › Cards and panels): rows stand in for
// a card's content until the sim's first answer is in, and a card whose car
// has left the map says so, with Close.

const road = (id: string, from: string, to: string, name: string) => ({
  id,
  class: 'arterial' as const,
  speedLimitKmh: 50,
  fromNodeId: from,
  toNodeId: to,
  laneWidthM: 3.5,
  forward: [{}],
  backward: [{}],
  name,
});
const node = (id: string, x: number, y: number) => ({
  id,
  position: [x, y] as [number, number],
  control: 'signal' as const,
});
const map = {
  graph: { lanes: [], roads: [], nodes: [] } as unknown as LaneGraph,
  network: {
    version: 1,
    bounds: { minX: -300, minY: -300, maxX: 300, maxY: 300 },
    nodes: [node('c', 0, 0), node('w', -200, 0), node('e', 200, 0), node('n', 0, -200)],
    roads: [
      road('main-n', 'c', 'n', 'Main St'),
      road('king-w', 'w', 'c', 'King St'),
      road('king-e', 'c', 'e', 'King St'),
    ],
    zones: [],
  },
} as unknown as EditorMap;

const answer: InspectedNode = {
  kind: 'node',
  nodeId: 'c',
  control: 'signal',
  approaches: [{ roadId: 'king-w', queued: 4, pedestriansWaiting: 0, averageWaitS: 31 }],
};

/** The parts of the roads controller the card reads with nothing being priced. */
const roads = {
  quote: null,
  error: undefined,
  active: false,
  busy: false,
  removing: false,
  settings: presets.local,
  setSettings: () => undefined,
} as unknown as RoadsController;

const junction: Selection = { kind: 'node', id: 'c' };
const card = (more: Partial<Parameters<typeof ContextPanel>[0]>) =>
  renderToStaticMarkup(
    createElement(ContextPanel, {
      map,
      selection: null,
      tool: null,
      full: false,
      onFull: () => undefined,
      onClose: () => undefined,
      roads,
      // Details only: the fix tiles, which ask for prices, are another test's.
      readOnly: true,
      ...more,
    }),
  );
const SKELETON = 'class="card-skeleton"';
const BUSY = 'aria-busy="true"';

describe('a tapped junction’s card', () => {
  it('shows rows in place of the sim’s answer until it is in, and is marked busy', () => {
    const waiting = card({ selection: junction, inspected: null });
    expect(waiting).toContain('Main St &amp; King St');
    expect(waiting).toContain(SKELETON);
    expect(waiting).toContain(BUSY);
    // Seen, not read out.
    expect(waiting).toMatch(/class="card-skeleton" aria-hidden="true"/);
  });

  it('shows the answer in their place once it is in', () => {
    const answered = card({ selection: junction, inspected: answer });
    expect(answered).not.toContain(SKELETON);
    expect(answered).not.toContain(BUSY);
    expect(answered).toContain('class="why');
  });
});

describe('a tapped road’s card', () => {
  it('needs no answer from the sim, so it never waits', () => {
    const markup = card({ selection: { kind: 'road', id: 'king-w' } });
    expect(markup).toContain('King St');
    expect(markup).not.toContain(SKELETON);
    expect(markup).not.toContain(BUSY);
  });
});

describe('a tapped car’s card', () => {
  const car = { id: 7, kind: AgentKind.car };

  it('shows rows until the sim has answered', () => {
    const waiting = card({ agent: car, agentNow: null });
    expect(waiting).toContain(SKELETON);
    expect(waiting).toContain(BUSY);
  });

  it('says the car has gone, with Close, and is no longer busy', () => {
    const gone = card({ agent: car, agentNow: 'gone' });
    expect(gone).toContain(t('agent.gone'));
    expect(gone).toMatch(new RegExp(`<button>${t('editor.close')}</button>`));
    expect(gone).not.toContain(SKELETON);
    expect(gone).not.toContain(BUSY);
  });

  it('gives way to a selection or a tool: their card is not the car’s', () => {
    expect(
      card({ agent: car, agentNow: null, selection: { kind: 'road', id: 'king-w' } }),
    ).not.toContain(SKELETON);
  });
});
