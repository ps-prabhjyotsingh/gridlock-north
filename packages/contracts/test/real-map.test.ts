import { describe, expect, it } from 'vitest';
import { RealMapSchema, RealScenerySchema, ZoneSchema, type RealMap } from '../src/index';

const square: [number, number][] = [
  [0, 0],
  [10, 0],
  [10, 10],
  [0, 10],
];

const map = (): RealMap => ({
  version: 1,
  id: 'streetsville',
  name: 'Streetsville, Mississauga',
  credit: {
    attribution: '© OpenStreetMap contributors',
    licence: 'ODbL-1.0',
    downloaded: '2026-12-22',
  },
  network: {
    version: 1,
    bounds: { minX: 0, minY: 0, maxX: 200, maxY: 200 },
    nodes: [
      { id: 'edge', position: [0, 100], control: 'none' },
      { id: 'end', position: [150, 100], control: 'none' },
    ],
    roads: [
      {
        id: 'queen',
        name: 'Queen Street South',
        class: 'arterial',
        speedLimitKmh: 40,
        fromNodeId: 'edge',
        toNodeId: 'end',
        laneWidthM: 3.5,
        forward: [{}],
        backward: [{}],
      },
    ],
    zones: [
      {
        id: 'out-queen',
        landUse: 'commercial',
        polygon: square,
        population: 9000,
        jobs: 4000,
        outside: true,
      },
    ],
  },
  scenery: {
    buildings: [{ kind: 'house', outline: square }],
    areas: [
      {
        kind: 'water',
        outline: square,
        holes: [
          [
            [4, 4],
            [6, 4],
            [6, 6],
          ],
        ],
      },
    ],
    lines: [
      {
        kind: 'rail',
        points: [
          [0, 0],
          // Scenery may reach past the map's bounds.
          [-50, 300],
        ],
      },
    ],
  },
});

describe('real maps (C16)', () => {
  it('parses a map and keeps all of it', () => {
    expect(RealMapSchema.parse(map())).toEqual(map());
  });

  it('checks the road network inside it', () => {
    const broken = map();
    broken.network.roads[0]!.toNodeId = 'nowhere';
    const result = RealMapSchema.safeParse(broken);
    expect(result.success).toBe(false);
    expect(result.error!.issues[0]!.path.slice(0, 2)).toEqual(['network', 'roads']);
  });

  it('needs a credit to show, and a real day', () => {
    const { credit } = map();
    for (const wrong of [
      { ...credit, attribution: '' },
      { ...credit, downloaded: 'December' },
      undefined,
    ]) {
      expect(RealMapSchema.safeParse({ ...map(), credit: wrong }).success).toBe(false);
    }
  });

  it('refuses shapes that can’t be drawn and kinds it doesn’t know', () => {
    const empty = { buildings: [], areas: [], lines: [] };
    expect(RealScenerySchema.safeParse(empty).success).toBe(true);
    for (const wrong of [
      { ...empty, buildings: [{ kind: 'castle', outline: square }] },
      { ...empty, buildings: [{ kind: 'house', outline: square.slice(0, 2) }] },
      { ...empty, areas: [{ kind: 'residential', outline: square }] },
      { ...empty, lines: [{ kind: 'stream', points: [[0, 0]] }] },
    ]) {
      expect(RealScenerySchema.safeParse(wrong).success).toBe(false);
    }
  });
});

describe('zones outside the map (C16)', () => {
  it('is a flag ordinary zones go without', () => {
    const zone = map().network.zones[0]!;
    expect(ZoneSchema.parse(zone).outside).toBe(true);
    const ordinary = { ...zone };
    delete ordinary.outside;
    expect('outside' in ZoneSchema.parse(ordinary)).toBe(false);
  });
});
