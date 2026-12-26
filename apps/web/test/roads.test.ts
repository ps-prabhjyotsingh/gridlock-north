import { expect, it } from 'vitest';
import type { NetworkNode, NetworkRoad, Point, RoadNetwork } from '@gridlock/contracts';
import { EditBatchSchema } from '@gridlock/contracts';
import { applyEdits, buildLaneGraph, g1TownNetwork, ON_V1_PRICES } from '@gridlock/sim';
import {
  buildRoadBatch,
  createIdAllocator,
  gridLayout,
  junctionControl,
  presets,
  removalBatch,
  snapPoint,
  type RoadKind,
} from '../src/editor/roads';
import { mapLookup, networkLookup } from '../src/editor/lookup';

const bounds = { minX: 0, minY: 0, maxX: 1000, maxY: 1000 };
const node = (id: string, position: Point): NetworkNode => ({ id, position, control: 'none' });
const road = (
  id: string,
  fromNodeId: string,
  toNodeId: string,
  kind: RoadKind = 'collector',
): NetworkRoad => ({
  id,
  fromNodeId,
  toNodeId,
  class: kind,
  speedLimitKmh: 50,
  laneWidthM: 3.5,
  forward: [{}],
  backward: [{}],
});
const empty: RoadNetwork = { version: 1, bounds, nodes: [], roads: [], zones: [] };

// Independent segment oracle: shared endpoints permit a meeting, never a
// positive-length collinear overlap. Include via segments as well as chords.
function geometryFaults(map: RoadNetwork): string[] {
  const positions = new Map(map.nodes.map((item) => [item.id, item.position]));
  const segments = map.roads.flatMap((item) => {
    const points = [
      positions.get(item.fromNodeId)!,
      ...(item.via ?? []),
      positions.get(item.toNodeId)!,
    ];
    return points.slice(1).map((b, i) => ({ road: item, a: points[i]!, b }));
  });
  const faults: string[] = [];
  const determinant = (a: Point, b: Point) => a[0] * b[1] - a[1] * b[0];
  const subtract = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]];
  for (let i = 0; i < segments.length; i++) {
    const a = segments[i]!;
    for (const b of segments.slice(0, i)) {
      if (a.road.id === b.road.id) continue;
      const r = subtract(a.b, a.a),
        s = subtract(b.b, b.a),
        offset = subtract(b.a, a.a);
      const denominator = determinant(r, s);
      if (Math.abs(denominator) < 1e-7) {
        if (Math.abs(determinant(offset, r)) > 1e-7) continue;
        const axis = Math.abs(r[0]) > Math.abs(r[1]) ? 0 : 1;
        if (
          Math.min(Math.max(a.a[axis], a.b[axis]), Math.max(b.a[axis], b.b[axis])) -
            Math.max(Math.min(a.a[axis], a.b[axis]), Math.min(b.a[axis], b.b[axis])) >
          1e-7
        )
          faults.push(`overlap: ${a.road.id}, ${b.road.id}`);
        continue;
      }
      const t = determinant(offset, s) / denominator,
        u = determinant(offset, r) / denominator;
      if (t < -1e-7 || t > 1 + 1e-7 || u < -1e-7 || u > 1 + 1e-7) continue;
      const point: Point = [a.a[0] + t * r[0], a.a[1] + t * r[1]];
      const joined = [a.road.fromNodeId, a.road.toNodeId].some(
        (id) =>
          [b.road.fromNodeId, b.road.toNodeId].includes(id) &&
          Math.hypot(positions.get(id)![0] - point[0], positions.get(id)![1] - point[1]) < 1e-7,
      );
      if (!joined) faults.push(`crossing: ${a.road.id}, ${b.road.id}`);
    }
  }
  return faults;
}

it.each([
  {
    name: 'side street then diagonal',
    start: [600, 460],
    end: [600, 620],
    tolerance: 30,
    diagonal: true,
  },
  {
    name: 'horizontal then diagonal',
    start: [400, 480],
    end: [680, 480],
    tolerance: 30,
    diagonal: true,
  },
  {
    name: 'horizontal overshoot',
    start: [400, 480],
    end: [680, 480],
    tolerance: 5,
    diagonal: false,
  },
])('settles G1 $name at $tolerance m', ({ start, end, tolerance, diagonal }) => {
  let map = g1TownNetwork();
  const strokes: [Point, Point][] = [[start as Point, end as Point]];
  if (diagonal)
    strokes.push([
      [330, 720],
      [720, 330],
    ]);
  for (const [index, stroke] of strokes.entries()) {
    const result = apply(map, [stroke], index === 0 ? 'local' : 'collector', tolerance);
    map = result.network;
    expect(geometryFaults(map)).toEqual([]);
    const lengths = result.graph.lanes
      .filter((lane) => lane.roadId)
      .map((lane) =>
        lane.points
          .slice(1)
          .reduce(
            (sum, point, i) =>
              sum + Math.hypot(point[0] - lane.points[i]![0], point[1] - lane.points[i]![1]),
            0,
          ),
      );
    expect(Math.min(...lengths)).toBeGreaterThanOrEqual(10);
  }
});
const network: RoadNetwork = {
  ...empty,
  nodes: [
    node('a', [100, 300]),
    node('b', [900, 300]),
    node('c', [100, 600]),
    node('d', [900, 600]),
  ],
  roads: [road('first', 'a', 'b'), road('second', 'c', 'd', 'arterial')],
};
function build(
  map: RoadNetwork,
  lines: [Point, Point][],
  kind: RoadKind = 'local',
  tolerance = 22,
) {
  return buildRoadBatch(map, lines, presets[kind], tolerance, createIdAllocator('test')(map));
}
function apply(
  map: RoadNetwork,
  lines: [Point, Point][],
  kind: RoadKind = 'local',
  tolerance = 22,
) {
  const preview = build(map, lines, kind, tolerance);
  EditBatchSchema.parse(preview.edits);
  const result = applyEdits(map, preview.edits, ON_V1_PRICES);
  return { ...result, graph: buildLaneGraph(result.network), preview };
}

it('snaps within the 44 point junction target before considering roads', () => {
  expect(snapPoint([115, 310], networkLookup(network), 22)).toEqual({
    point: [100, 300],
    nodeId: 'a',
  });
});
it('projects a road end onto the middle of the nearest road', () => {
  expect(snapPoint([450, 315], networkLookup(network), 22)).toEqual({ point: [450, 300] });
});
it('leaves a point outside the target alone', () => {
  expect(snapPoint([450, 350], networkLookup(network), 22)).toEqual({ point: [450, 350] });
});
it('splits a collector into a T and preserves its properties and lanes', () => {
  const original = {
    ...network,
    roads: [
      { ...network.roads[0]!, laneWidthM: 4, forward: [{ arrows: ['through' as const] }, {}] },
    ],
  };
  const { network: next } = apply(original, [
    [
      [450, 100],
      [450, 310],
    ],
  ]);
  const halves = next.roads.filter((item) => item.class === 'collector');
  expect({
    count: halves.length,
    properties: halves.map(({ class: kind, speedLimitKmh, laneWidthM, forward, backward }) => ({
      class: kind,
      speedLimitKmh,
      laneWidthM,
      forward,
      backward,
    })),
    control: next.nodes.find((item) => item.position[0] === 450 && item.position[1] === 300)
      ?.control,
  }).toEqual({
    count: 2,
    properties: [false, true].map((reachesOriginalEnd) => ({
      class: 'collector',
      speedLimitKmh: 50,
      laneWidthM: 4,
      forward: reachesOriginalEnd ? [{ arrows: ['through'] }, {}] : [{}, {}],
      backward: [{}],
    })),
    control: 'stop',
  });
});
it('keeps bays and arrows only on approaches to the original junctions after splits', () => {
  const existing: NetworkRoad = {
    ...network.roads[0]!,
    forward: [{ bayLengthM: 40, arrows: ['left'] }, { arrows: ['through', 'right'] }],
    backward: [{ bayLengthM: 30, arrows: ['left'] }, { arrows: ['through'] }],
  };
  const original = { ...network, roads: [existing] };
  const { network: next } = apply(original, [
    [
      [350, 100],
      [350, 500],
    ],
    [
      [650, 100],
      [650, 500],
    ],
  ]);
  const pieces = next.roads.filter((item) => item.class === 'collector');
  expect(pieces).toHaveLength(3);
  expect(
    pieces.map(({ fromNodeId, toNodeId, forward, backward }) => ({
      atStart: fromNodeId === existing.fromNodeId,
      atEnd: toNodeId === existing.toNodeId,
      forward,
      backward,
    })),
  ).toEqual([
    { atStart: true, atEnd: false, forward: [{}, {}], backward: existing.backward },
    { atStart: false, atEnd: false, forward: [{}, {}], backward: [{}, {}] },
    { atStart: false, atEnd: true, forward: existing.forward, backward: [{}, {}] },
  ]);
  expect(original.roads[0]).toEqual(existing);
});
it('crosses two roads in one batch and assigns each new crossing a two-way stop', () => {
  const { network: next, preview } = apply(network, [
    [
      [450, 100],
      [450, 850],
    ],
  ]);
  expect({
    removed: preview.edits.filter((edit) => edit.op === 'removeRoad').map((edit) => edit.roadId),
    roads: next.roads.length,
    crossings: next.nodes
      .filter((item) => item.position[0] === 450 && [300, 600].includes(item.position[1]))
      .map((item) => item.control),
  }).toEqual({ removed: ['first', 'second'], roads: 7, crossings: ['stop', 'stop'] });
});
it('an end near an existing junction reuses it and keeps its control', () => {
  const original = {
    ...network,
    nodes: network.nodes.map((item) =>
      item.id === 'a' ? { ...item, control: 'all_way_stop' as const } : item,
    ),
  };
  const { network: next, preview } = apply(original, [
    [
      [100, 100],
      [115, 302],
    ],
  ]);
  expect({
    added: next.nodes.length - original.nodes.length,
    control: next.nodes.find((item) => item.id === 'a')?.control,
    removed: preview.edits.filter((edit) => edit.op === 'removeRoad').length,
    end: next.roads.at(-1)?.toNodeId,
  }).toEqual({ added: 1, control: 'all_way_stop', removed: 0, end: 'a' });
});
it('a crossing near an existing junction joins it without a sliver', () => {
  const { network: next, preview } = apply(network, [
    [
      [110, 120],
      [110, 450],
    ],
  ]);
  expect({
    added: next.nodes.length - network.nodes.length,
    removed: preview.edits.filter((edit) => edit.op === 'removeRoad').length,
    joining: next.roads.filter((item) => item.fromNodeId === 'a' || item.toNodeId === 'a').length,
  }).toEqual({ added: 2, removed: 0, joining: 3 });
});
it.each<[RoadKind[], string]>([
  [['local', 'local'], 'none'],
  [['collector', 'local'], 'stop'],
  [['arterial', 'local'], 'stop'],
  [['collector', 'collector'], 'all_way_stop'],
  [['arterial', 'collector'], 'signal'],
  [['arterial', 'arterial'], 'signal'],
  [['local', 'collector', 'arterial'], 'signal'],
  [['local'], 'none'],
])('control table: %j → %s', (classes, control) => {
  expect(junctionControl(classes)).toEqual(control);
});
it('worker supplies priority roads and balanced signal plans when omitted', () => {
  const stopped = apply(network, [
    [
      [450, 100],
      [450, 450],
    ],
  ]);
  const signalled = apply(
    network,
    [
      [
        [450, 450],
        [450, 850],
      ],
    ],
    'collector',
  );
  const stop = stopped.network.nodes.find(
    (item) => item.position[0] === 450 && item.position[1] === 300,
  )!;
  const signal = signalled.network.nodes.find(
    (item) => item.position[0] === 450 && item.position[1] === 600,
  )!;
  expect({
    omittedPriority: stop.priorityRoadIds,
    omittedPlan: signal.signalPlan,
    priority: stopped.graph.nodes.find((item) => item.id === stop.id)?.priorityRoadIds?.length,
    phases:
      (signalled.graph.nodes.find((item) => item.id === signal.id)?.signalPlan?.phases.length ??
        0) >= 2,
  }).toEqual({ omittedPriority: undefined, omittedPlan: undefined, priority: 2, phases: true });
});
it.each([120, 180, 240] as const)(
  'grid uses %s m blocks and fits whole blocks inside bounds',
  (block) => {
    const lines = gridLayout([-20, -10], [1000, 1000], block, bounds);
    expect({
      first: lines[0],
      last: lines.at(-1),
      count: lines.length,
      inside: lines.flat().every(([x, y]) => x >= 0 && y >= 0 && x <= 1000 && y <= 1000),
    }).toEqual({
      first: [
        [0, 0],
        [0, Math.floor(1000 / block) * block],
      ],
      last: [
        [0, Math.floor(1000 / block) * block],
        [Math.floor(1000 / block) * block, Math.floor(1000 / block) * block],
      ],
      count: 2 * (Math.floor(1000 / block) + 1),
      inside: true,
    });
  },
);
it('a small grid is one accepted batch with shared junctions', () => {
  const { network: next, preview } = apply(
    empty,
    gridLayout([100, 100], [460, 460], 180, bounds),
    'collector',
  );
  expect({
    nodes: next.nodes.length,
    roads: next.roads.length,
    edits: preview.edits.length,
    controls: [...new Set(next.nodes.map((item) => item.control))],
  }).toEqual({ nodes: 9, roads: 12, edits: 21, controls: ['all_way_stop'] });
});
it('grid refuses rectangles over the edit limit before allocation', () => {
  expect(() =>
    gridLayout([0, 0], [10000, 10000], 120, { ...bounds, maxX: 10000, maxY: 10000 }),
  ).toThrow('too_many_edits');
});
// 500 roads; the shared CI runner is slow.
it('counts existing-road splits as part of the edit limit', () => {
  const many: RoadNetwork = { ...empty, nodes: [], roads: [] };
  for (let i = 0; i < 500; i++) {
    many.nodes.push(node(`a${i}`, [10, 10 + i]), node(`b${i}`, [990, 10 + i]));
    many.roads.push(road(`r${i}`, `a${i}`, `b${i}`));
  }
  expect(() =>
    build(
      many,
      [
        [
          [500, 0],
          [500, 1000],
        ],
      ],
      'local',
      0,
    ),
  ).toThrow('too_many_edits');
}, 30_000);
it('refuses a grid smaller than one block', () => {
  expect(() => gridLayout([0, 0], [100, 200], 120, bounds)).toThrow('too_small');
});
it('ids avoid all network ids and earlier previews in the session', () => {
  const allocate = createIdAllocator('test');
  const map = {
    ...empty,
    nodes: [node('test-1', [0, 0])],
    roads: [road('test-2', 'test-1', 'other')],
  };
  const first = allocate(map);
  const a = first(),
    b = first();
  const later = allocate({ ...map, nodes: [...map.nodes, node('test-5', [1, 1])] });
  expect([a, b, later(), first()]).toEqual(['test-3', 'test-4', 'test-6', 'test-7']);
});
it('removal also removes only junctions left without roads', () => {
  const next = applyEdits(network, removalBatch(network, 'first'), ON_V1_PRICES);
  expect({
    nodes: next.network.nodes.map((item) => item.id),
    roads: next.network.roads.map((item) => item.id),
    refund: next.cost < 0,
  }).toEqual({ nodes: ['c', 'd'], roads: ['second'], refund: true });
});
it('per-map lookup is reused and indexed paths match the network', () => {
  const map = { network, graph: buildLaneGraph(network) };
  const first = mapLookup(map);
  expect({
    cached: first === mapLookup(map),
    path: first.paths.get('first'),
    junctionRoads: first.network?.roadsAt.get('a')?.map((item) => item.id),
  }).toEqual({
    cached: true,
    path: [
      [100, 300],
      [900, 300],
    ],
    junctionRoads: ['first'],
  });
});
it('Full controls build three lanes one way at the class speed', () => {
  const preview = buildRoadBatch(
    empty,
    [
      [
        [100, 100],
        [400, 100],
      ],
    ],
    { class: 'arterial', lanes: 3, oneWay: true },
    22,
    createIdAllocator('full')(empty),
  );
  const result = applyEdits(empty, preview.edits, ON_V1_PRICES);
  const graph = buildLaneGraph(result.network);
  expect({
    forward: result.network.roads[0]?.forward.length,
    backward: result.network.roads[0]?.backward,
    speed: result.network.roads[0]?.speedLimitKmh,
    width: result.network.roads[0]?.laneWidthM,
    lanes: graph.lanes.length,
  }).toEqual({ forward: 3, backward: [], speed: 60, width: 3.5, lanes: 3 });
});
it.each<[[Point, Point]]>([
  [
    [
      [200, 300],
      [800, 300],
    ],
  ],
  [
    [
      [0, 300],
      [500, 300],
    ],
  ],
  [
    [
      [0, 300],
      [1000, 300],
    ],
  ],
])('refuses coincident roads: %j', (line) => {
  expect(() => build(network, [line])).toThrow('overlap');
});
it('preserves explicit junction settings when a named road is split', () => {
  const original = {
    ...network,
    nodes: network.nodes.map((item) =>
      item.id === 'a' ? { ...item, control: 'stop' as const, priorityRoadIds: ['first'] } : item,
    ),
  };
  const { network: next } = apply(original, [
    [
      [450, 100],
      [450, 450],
    ],
  ]);
  const retained = next.nodes.find((item) => item.id === 'a')!;
  const replacement = next.roads.find((item) => item.fromNodeId === 'a')!;
  expect({ control: retained.control, priority: retained.priorityRoadIds }).toEqual({
    control: 'stop',
    priority: [replacement.id],
  });
});
it.each<[string, [Point, Point][]]>([
  [
    'across an arterial',
    [
      [
        [475, 477.5],
        [605, 477.5],
      ],
    ],
  ],
  [
    'T onto a collector',
    [
      [
        [227.5, 352.5],
        [290, 352.5],
      ],
    ],
  ],
  ['small grid', gridLayout([102.5, 102.5], [342.5, 342.5], 120, bounds)],
])('G1 accepts %s and builds its lane graph', (_name, lines) => {
  const town = g1TownNetwork();
  const { network: next, graph, inverse } = apply(town, lines, 'local', 5);
  const restored = applyEdits(next, inverse, ON_V1_PRICES).network;
  expect({
    moreRoads: next.roads.length > town.roads.length,
    lanes: graph.lanes.length > 0,
    restoredNodes: restored.nodes.length,
    restoredRoads: restored.roads.length,
  }).toEqual({
    moreRoads: true,
    lanes: true,
    restoredNodes: town.nodes.length,
    restoredRoads: town.roads.length,
  });
});
