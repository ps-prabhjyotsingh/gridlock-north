import {
  applyEdits,
  balancedSignalPlan,
  buildLaneGraph,
  g1TownNetwork,
  ON_V1_PRICES,
} from '@gridlock/sim';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { affordable, CornerFixes, fixPrice } from '../src/editor/CornerFixes';
import {
  cornerFixes,
  greenFor,
  MAX_FIXES,
  protectedLeft,
  sameEdits,
} from '../src/editor/corner-fixes';
import { junctionRoads } from '../src/editor/intersections';
import type { EditorMap } from '../src/editor/selection';
import type { Answer } from '../src/editor/use-ask';
import type { RoadsController } from '../src/editor/use-roads';
import { t } from '../src/i18n/play';

const network = g1TownNetwork();
const map: EditorMap = { network, graph: buildLaneGraph(network) };
const withControl = (control: string) =>
  network.nodes.find(
    (node) => node.control === control && junctionRoads(network, node.id).length >= 3,
  )!;
const signal = withControl('signal');
const stop = withControl('stop');
const kinds = (nodeId: string, hint?: Parameters<typeof cornerFixes>[2]) =>
  cornerFixes(map, nodeId, hint).map((fix) => fix.kind);
/** A road arriving at a node, with lanes on the way in. */
const roadInto = (nodeId: string) =>
  junctionRoads(network, nodeId).find((road) => road.toNodeId === nodeId)!;

describe('the fixes a junction offers', () => {
  it('offers the general fixes where the sim names no cause, leaving out what is there already', () => {
    // Lights already: no "Traffic light".
    expect(kinds(signal.id)).toEqual(['addLane', 'roundabout', 'stop']);
    // A stop sign already: no "Stop sign".
    expect(kinds(stop.id)).toEqual(['signal', 'addLane', 'roundabout']);
    for (const node of [signal, stop]) {
      expect(cornerFixes(map, node.id).length).toBeLessThanOrEqual(MAX_FIXES);
    }
  });

  it('puts a starved left turn’s own fixes first: an arrow where there are lights, and a bay on that road', () => {
    const starved = (roadId: string) =>
      cornerFixes(map, signal.id, { cause: { kind: 'leftTurnStarved', roadId } });
    // The road the left-arrow preset serves gets the arrow first.
    const served = junctionRoads(network, signal.id).find((road) =>
      starved(road.id).some((fix) => fix.kind === 'leftArrow'),
    )!;
    expect(starved(served.id).map((fix) => fix.kind)).toEqual(['leftArrow', 'leftBay', 'addLane']);
    // Another road gets its bay first, and no arrow that would serve someone else.
    const road = roadInto(signal.id);
    const fixes = starved(road.id);
    expect(road.id).not.toBe(served.id);
    expect(fixes.map((fix) => fix.kind)[0]).toBe('leftBay');
    expect(fixes.some((fix) => fix.kind === 'leftArrow')).toBe(false);
    const bay = fixes[0]!;
    expect(bay.id).toBe(`leftBay:${road.id}`);
    // The bay goes on the lanes arriving here, on the road the sim named.
    expect(bay.edits.every((edit) => edit.op === 'setLanes' && edit.roadId === road.id)).toBe(true);
    const arriving = bay.edits.find(
      (edit) => edit.op === 'setLanes' && edit.direction === 'forward',
    );
    expect(arriving?.op === 'setLanes' && arriving.lanes[0]?.bayLengthM).toBeGreaterThan(0);
    // No lights at a stop sign: no arrow there.
    const other = roadInto(stop.id);
    expect(kinds(stop.id, { cause: { kind: 'leftTurnStarved', roadId: other.id } })).toEqual([
      'leftBay',
      'signal',
      'addLane',
    ]);
  });

  it('offers a retiming for a long red only where it gives that road more green, never the timing the lights run', () => {
    const current = signal.signalPlan ?? balancedSignalPlan(network, signal.id);
    const roads = junctionRoads(network, signal.id);
    const helped: string[] = [];
    for (const road of roads) {
      const fixes = cornerFixes(map, signal.id, {
        cause: { kind: 'longRed', roadId: road.id, waitS: 70 },
      });
      // The town's lights run the balanced plan, so that is never a change.
      expect(fixes.some((fix) => fix.kind === 'balanced')).toBe(false);
      const retime = fixes.find((fix) => fix.kind === 'favourMain');
      if (!retime) continue;
      const edit = retime.edits[0]!;
      const plan = edit.op === 'setControl' ? edit.signalPlan! : current;
      expect(greenFor(plan, road.id), road.id).toBeGreaterThan(greenFor(current, road.id));
      helped.push(road.id);
    }
    // Favouring the main road helps the main road's approaches, and is not
    // offered for a side road it would cut (Codex: Birch St at G1 n0_4).
    expect(helped.length).toBeGreaterThan(0);
    expect(helped.length).toBeLessThan(roads.length);
  });

  it('offers an arrow for a starved left only if it gives that road’s left a phase of its own', () => {
    for (const road of junctionRoads(network, signal.id)) {
      const arrow = cornerFixes(map, signal.id, {
        cause: { kind: 'leftTurnStarved', roadId: road.id },
      }).find((fix) => fix.kind === 'leftArrow');
      if (!arrow) continue;
      const edit = arrow.edits[0]!;
      expect(edit.op === 'setControl' && protectedLeft(edit.signalPlan!, road.id), road.id).toBe(
        true,
      );
    }
  });

  it('reads a signal plan for a road: its green time, and whether its left has an arrow', () => {
    const plan = {
      offsetS: 0,
      phases: [
        {
          green: [{ fromRoadId: 'a', movements: ['left'] as const }],
          greenS: 8,
          amberS: 3,
          allRedS: 1,
        },
        {
          green: [
            { fromRoadId: 'a', movements: ['through', 'right'] as const },
            { fromRoadId: 'b', movements: ['left', 'through'] as const },
          ],
          greenS: 20,
          amberS: 3,
          allRedS: 1,
        },
      ],
    };
    const mutable = structuredClone(plan) as unknown as Parameters<typeof greenFor>[0];
    expect(greenFor(mutable, 'a')).toBe(28);
    expect(greenFor(mutable, 'b')).toBe(20);
    expect(greenFor(mutable, 'c')).toBe(0);
    expect(protectedLeft(mutable, 'a')).toBe(true);
    // B's left shares its phase with traffic going straight: no arrow.
    expect(protectedLeft(mutable, 'b')).toBe(false);
  });

  it('adds the lane where the queue is longest, or on the biggest road in when nobody is waiting', () => {
    const roads = junctionRoads(network, stop.id);
    const busiest = roads.at(-1)!;
    const told = cornerFixes(map, stop.id, { busiestRoadId: busiest.id });
    expect(told.find((fix) => fix.kind === 'addLane')?.id).toBe(`addLane:${busiest.id}`);
    const lanesIn = (road: (typeof roads)[number]) =>
      (road.toNodeId === stop.id ? road.forward : road.backward).length;
    const most = Math.max(...roads.map(lanesIn));
    const untold = cornerFixes(map, stop.id).find((fix) => fix.kind === 'addLane')!;
    const chosen = roads.find((road) => untold.id === `addLane:${road.id}`)!;
    expect(lanesIn(chosen)).toBe(most);
  });

  it('offers nothing where roads don’t meet, or for a junction the map doesn’t have', () => {
    const bend = network.nodes.find((node) => junctionRoads(network, node.id).length === 2)!;
    expect(cornerFixes(map, bend.id)).toEqual([]);
    expect(cornerFixes(map, 'nowhere')).toEqual([]);
    expect(cornerFixes({ graph: map.graph }, signal.id)).toEqual([]);
  });

  it('proposes edits the sim accepts and prices', () => {
    for (const node of [signal, stop]) {
      for (const hint of [
        {},
        { cause: { kind: 'leftTurnStarved', roadId: roadInto(node.id).id } } as const,
        { cause: { kind: 'longRed', roadId: roadInto(node.id).id, waitS: 70 } } as const,
      ]) {
        for (const fix of cornerFixes(map, node.id, hint)) {
          // Throws an EditFailure for a batch the worker would refuse.
          const applied = applyEdits(network, fix.edits, ON_V1_PRICES);
          expect(Number.isFinite(applied.cost), `${fix.id} at ${node.id}`).toBe(true);
        }
      }
    }
  });

  it('tells a quote on screen from another fix’s', () => {
    const [first, second] = cornerFixes(map, stop.id);
    expect(sameEdits(first!.edits, structuredClone(first!.edits))).toBe(true);
    expect(sameEdits(first!.edits, second!.edits)).toBe(false);
  });
});

describe('a fix tile', () => {
  it('says its price, or that it can’t be had', () => {
    expect(fixPrice(undefined)).toBe('…');
    expect(fixPrice({ cost: 40_000 })).toBe('$40,000');
    expect(fixPrice({ cost: 0 })).toBe('Free');
    expect(fixPrice({ cost: -1_200 })).toBe('Get $1,200 back');
    expect(fixPrice({ refused: 'road_too_short' })).toBe('Roads here are too short');
    expect(fixPrice({ refused: 'node_in_use' })).toBe("Doesn't fit here");
    expect(fixPrice({ refused: 'over_budget' })).toBe('Costs more than you have');
  });

  it('takes a fix that costs more than the money left for one it can’t have', () => {
    expect(affordable({ cost: 50_000 }, 40_000)).toEqual({ refused: 'over_budget' });
    expect(affordable({ cost: 40_000 }, 40_000)).toEqual({ cost: 40_000 });
    // Money back is always affordable; with no budget, anything is.
    expect(affordable({ cost: -9_000 }, 0)).toEqual({ cost: -9_000 });
    expect(affordable({ cost: 50_000 })).toEqual({ cost: 50_000 });
    expect(affordable(undefined, 10)).toBeUndefined();
  });

  const roads = (quote: RoadsController['quote'] = null) =>
    ({ quote, busy: false }) as RoadsController;
  const tiles = (markup: string) =>
    [...markup.matchAll(/<button class="fix-tile"[^>]*>.*?<\/button>/g)].map(([tile]) => tile);
  const render = (
    controller: RoadsController,
    cause?: Parameters<typeof CornerFixes>[0]['cause'],
  ) =>
    renderToStaticMarkup(
      createElement(CornerFixes, {
        map,
        nodeId: stop.id,
        cause,
        roads: controller,
        // Never answers: the tiles show as they are while their prices are asked.
        ask: () => new Promise<Answer>(() => undefined),
        onPick: () => undefined,
      }),
    );

  it('shows the fixes under "General fixes", or "Try here" when there is a cause', () => {
    const general = render(roads());
    expect(general).toContain(`>${t('corner.generalFixes')}</h3>`);
    expect(tiles(general)).toHaveLength(3);
    expect(tiles(general)[0]).toContain(`<strong>${t('intersections.preset.signal')}</strong>`);
    const named = render(roads(), { kind: 'leftTurnStarved', roadId: roadInto(stop.id).id });
    expect(named).toContain(`>${t('corner.tryHere')}</h3>`);
    // A queue backing up from the next junction has no fix here of its own.
    const spill = render(roads(), { kind: 'spillback', fromNodeId: signal.id });
    expect(spill).toContain(`>${t('corner.generalFixes')}</h3>`);
  });

  it('marks the tile whose edit is being priced below, and no other', () => {
    const [first] = cornerFixes(map, stop.id);
    const pressed = tiles(
      render(roads({ requestId: 'quote-1', edits: first!.edits, status: 'quoted', cost: 1 })),
    ).map((tile) => tile.includes('aria-pressed="true"'));
    expect(pressed).toEqual([true, false, false]);
    expect(tiles(render(roads())).some((tile) => tile.includes('aria-pressed="true"'))).toBe(false);
  });
});
