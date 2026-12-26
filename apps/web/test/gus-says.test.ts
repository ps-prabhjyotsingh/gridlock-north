import type { HintPin, IncidentEvent, LaneGraph } from '@gridlock/contracts';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Incident } from '../src/editor/incident-log';
import type { EditorMap } from '../src/editor/selection';
import { GusBubble, gusWords, helpsAt } from '../src/hud/GusBubble';
import { EMPTY_LOT, FIRST_MINUTE, gusLine, saidAfter } from '../src/hud/gus-says';
import { t } from '../src/i18n/play';

// When Gus speaks, and what he says (B29; M2 decisions: he speaks about
// incidents, and once a run points at the first jammed corner).

/** The game clock the tests' incidents begin at: 7:39 AM. */
const NOW = 7 * 3600 + 39 * 60;
let nextId = 0;
const incident = (id: number, more: Partial<IncidentEvent> = {}): Incident => ({
  id,
  events: [
    {
      clockS: 7 * 3600 + 39 * 60,
      event: {
        id: nextId++,
        incidentId: id,
        kind: 'crash',
        cause: 'ran_red_light',
        tick: 100,
        x: 10,
        y: 20,
        agentIds: [],
        nodeId: 'c',
        ...more,
      },
    },
  ],
});
const pin = (nodeId: string): HintPin => ({ nodeId }) as HintPin;

describe('when Gus speaks', () => {
  it('has nothing to say while nothing has happened', () => {
    expect(gusLine(new Set(), [], [])).toBeNull();
    expect(gusLine(new Set(), [{ id: 1, events: [] }], [])).toBeNull();
  });

  it('points at the first junction the sim flags, once a run', () => {
    const line = gusLine(new Set(), [], [pin('c'), pin('d')])!;
    expect(line).toEqual({ id: FIRST_MINUTE, kind: 'firstMinute', nodeId: 'c' });
    const said = saidAfter(new Set(), line, []);
    // Jams come and go after that without a word from him: pins do that.
    expect(gusLine(said, [], [pin('d')])).toBeNull();
    expect(gusLine(said, [], [])).toBeNull();
  });

  it('speaks of an incident as it begins, the newest first, and before his pointer', () => {
    const log = [incident(1), incident(2)];
    const line = gusLine(new Set(), log, [pin('c')])!;
    expect(line.kind).toBe('incident');
    expect(line.id).toBe('incident-2');
  });

  it('does not work back through older incidents: his list has them', () => {
    const log = [incident(1), incident(2)];
    const line = gusLine(new Set(), log, [])!;
    const said = saidAfter(new Set(), line, log);
    expect([...said].sort()).toEqual(['incident-1', 'incident-2']);
    // Nothing more of those; then the pointer, if it is still unsaid; then a new incident.
    expect(gusLine(said, log, [])).toBeNull();
    expect(gusLine(said, log, [pin('c')])!.kind).toBe('firstMinute');
    expect(gusLine(said, [...log, incident(3)], [])!.id).toBe('incident-3');
  });

  it('says a thing once: more events of the same incident are not a new line', () => {
    const first = incident(4);
    const line = gusLine(new Set(), [first], [])!;
    const said = saidAfter(new Set(), line, [first]);
    const grown = { ...first, events: [...first.events, ...incident(4, { kind: 'call' }).events] };
    expect(gusLine(said, [grown], [])).toBeNull();
  });
});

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
const map = {
  graph: { lanes: [], roads: [], nodes: [], zones: [] } as unknown as LaneGraph,
  network: {
    version: 1,
    bounds: { minX: -300, minY: -300, maxX: 300, maxY: 300 },
    nodes: [
      { id: 'c', position: [5, 6], control: 'signal' },
      { id: 'w', position: [-200, 0], control: 'none' },
      { id: 'n', position: [0, -200], control: 'none' },
    ],
    roads: [road('king-w', 'w', 'c', 'King St'), road('main-n', 'c', 'n', 'Main St')],
    zones: [],
  },
} as unknown as EditorMap;

describe('what Gus says', () => {
  it('names the junction where traffic is backing up, and can show it', () => {
    const words = gusWords({ id: FIRST_MINUTE, kind: 'firstMinute', nodeId: 'c' }, map)!;
    expect(words.tone).toBe('info');
    expect(words.tag).toBe('King St & Main St');
    expect(words.text).toBe('Traffic is backing up at King St & Main St. Tap it to see why.');
    expect(words.at).toEqual([5, 6]);
    expect(words.facts).toEqual([]);
  });

  it('says why an incident happened, with what is known, in the tone of its kind', () => {
    const crash = gusWords(
      { id: 'incident-1', kind: 'incident', incident: incident(1, { laneIds: ['a', 'b'] }) },
      map,
    )!;
    expect(crash.tone).toBe('danger');
    expect(crash.tag).toBe('Crash · King St & Main St · 7:39 AM');
    expect(crash.text).toBe('A driver ran a red light at King St & Main St.');
    expect(crash.facts).toEqual(['2 lanes blocked']);
    expect(crash.at).toEqual([10, 20]);
    // A near-miss opens with "Close call."
    const miss = gusWords(
      {
        id: 'incident-2',
        kind: 'incident',
        incident: incident(2, { kind: 'near_miss', cause: 'ran_red_light', spareS: 0.6 }),
      },
      map,
    )!;
    expect(miss.tone).toBe('warn');
    expect(miss.text).toBe('Close call. A driver ran a red light at King St & Main St.');
  });

  it('says what is so now: a breakdown the tow truck has cleared no longer blocks lanes', () => {
    const broken = incident(3, {
      kind: 'breakdown',
      cause: 'mechanical_failure',
      laneIds: ['a'],
    });
    const line = { id: 'incident-3', kind: 'incident', incident: broken } as const;
    expect(gusWords(line, map)!.facts).toEqual(['1 lane blocked']);
    // The tow truck has taken the car away (A19): its all-clear.
    broken.events.push({
      clockS: NOW + 600,
      event: { ...broken.events[0]!.event, id: 4, kind: 'cleared', responder: 'tow_truck' },
    });
    expect(gusWords(line, map)!.facts).toEqual([]);
  });

  it('has no words for an incident with nothing in it', () => {
    expect(
      gusWords({ id: 'incident-9', kind: 'incident', incident: { id: 9, events: [] } }, map),
    ).toBeNull();
  });
});

describe('Gus’s bubble', () => {
  const bubble = (line: Parameters<typeof GusBubble>[0]['line']) =>
    renderToStaticMarkup(
      createElement(GusBubble, {
        line,
        map,
        onShow: () => undefined,
        onDismiss: () => undefined,
      }),
    );

  it('offers the place and a way to close it, and is not itself read out (Gus’s status is)', () => {
    const markup = bubble({ id: FIRST_MINUTE, kind: 'firstMinute', nodeId: 'c' });
    expect(markup).not.toContain('role="status"');
    expect(markup).not.toContain('aria-live');
    expect(markup).toContain(`aria-label="${t('gus.bubble')}"`);
    expect(markup).toContain('data-tone="info"');
    expect(markup).toContain('data-line="firstMinute"');
    expect(markup).toContain('Traffic is backing up at King St &amp; Main St. Tap it to see why.');
    expect(markup).toContain(`>${t('gus.actions.show')}</button>`);
    expect(markup).toContain(`aria-label="${t('editor.close')}"`);
    // The tone's dot is decoration.
    expect(markup).toContain('<i aria-hidden="true"></i>');
  });

  it('has no "Show me" where there is nowhere to show', () => {
    const markup = bubble({ id: FIRST_MINUTE, kind: 'firstMinute', nodeId: 'gone' });
    expect(markup).toContain(t('gus.firstMinute', { place: t('incident.place.junction') }));
    expect(markup).not.toContain(t('gus.actions.show'));
  });
});

describe('"What helps?"', () => {
  // The same town with a third road at c: c is now a junction.
  const junction = {
    ...map,
    network: {
      ...map.network!,
      nodes: [...map.network!.nodes, { id: 's', position: [0, 200], control: 'none' }],
      roads: [...map.network!.roads, road('main-s', 'c', 's', 'Main St')],
    },
  } as unknown as EditorMap;

  it('opens the junction where an incident happened, or the nearer junction of its road', () => {
    expect(helpsAt({ id: 'incident-1', kind: 'incident', incident: incident(1) }, junction)).toBe(
      'c',
    );
    // On King St, west of c: c is its only junction end (w is a dead end).
    const onRoad = incident(2, { nodeId: undefined, roadId: 'king-w', x: -150, y: 0 });
    expect(helpsAt({ id: 'incident-2', kind: 'incident', incident: onRoad }, junction)).toBe('c');
    // His first-minute pointer: the junction he points at.
    expect(helpsAt({ id: FIRST_MINUTE, kind: 'firstMinute', nodeId: 'c' }, junction)).toBe('c');
  });

  it('is not offered where there is no junction to fix', () => {
    // Only two roads meet at c here: a bend, with no junction fixes.
    expect(helpsAt({ id: 'incident-1', kind: 'incident', incident: incident(1) }, map)).toBeNull();
    expect(helpsAt({ id: 'incident-1', kind: 'incident', incident: incident(1) }, null)).toBeNull();
  });

  it('shows in the bubble only when the game offers it', () => {
    const line = { id: FIRST_MINUTE, kind: 'firstMinute', nodeId: 'c' } as const;
    const markup = (onHelps?: (id: string) => void) =>
      renderToStaticMarkup(
        createElement(GusBubble, {
          line,
          map: junction,
          onShow: () => undefined,
          ...(onHelps ? { onHelps } : {}),
          onDismiss: () => undefined,
        }),
      );
    expect(markup(() => undefined)).toContain(`>${t('gus.actions.whatHelps')}</button>`);
    expect(markup()).not.toContain(t('gus.actions.whatHelps'));
  });
});

describe('on the blank lot', () => {
  it('says how to start, for a finger or a mouse, with nowhere to show and nothing to fix', () => {
    expect(gusWords(EMPTY_LOT, map, false)).toEqual({
      tone: 'info',
      tag: t('empty.title'),
      text: t('empty.body.touch'),
      facts: [],
      at: null,
    });
    expect(gusWords(EMPTY_LOT, map, true)!.text).toBe(t('empty.body.mouse'));
    expect(helpsAt(EMPTY_LOT, map)).toBeNull();
  });
});
