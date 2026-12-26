import type {
  IntersectionControl,
  NetworkLane,
  NetworkRoad,
  Point,
  RoadNetwork,
} from '@gridlock/contracts';
import { buildLaneGraph } from '@gridlock/sim';
import { describe, expect, it } from 'vitest';
import { centreMarking } from '../src/rendering/map';
import {
  coreOutline,
  crosswalks,
  dashes,
  hull,
  junctionShapes,
  lineLength,
  offsetLine,
  roadShape,
  roadSides,
  stopBars,
} from '../src/rendering/roads';

// The roads' shapes for drawing (B28): everything from the lanes the sim
// built, so paint and cars agree.

/**
 * Four roads into junction c, each from 200 m out. The west road arrives
 * eastbound with `westLanes`; the south road ends at a dead end.
 */
function town(
  westLanes: NetworkLane[] = [{}],
  control: IntersectionControl = 'none',
  more: Partial<RoadNetwork['nodes'][number]> = {},
): RoadNetwork {
  const road = (
    id: string,
    from: string,
    klass: NetworkRoad['class'],
    forward: NetworkLane[] = [{}],
    backward: NetworkLane[] = [{}],
  ): NetworkRoad => ({
    id,
    class: klass,
    speedLimitKmh: 50,
    fromNodeId: from,
    toNodeId: 'c',
    laneWidthM: 3.5,
    forward,
    backward,
  });
  const node = (id: string, x: number, y: number) => ({
    id,
    position: [x, y] as [number, number],
    control: 'none' as const,
  });
  return {
    version: 1,
    bounds: { minX: -250, minY: -250, maxX: 250, maxY: 250 },
    nodes: [
      { ...node('c', 0, 0), control, ...more },
      node('w', -200, 0),
      node('n', 0, -200),
      node('s', 0, 200),
      node('e', 200, 0),
    ],
    roads: [
      road('rw', 'w', 'arterial', westLanes),
      road('rn', 'n', 'local'),
      road('rs', 's', 'local'),
      road('re', 'e', 'collector'),
    ],
    zones: [],
  };
}

const shapesOf = (network: RoadNetwork) => {
  const graph = buildLaneGraph(network);
  const lanes = new Map(graph.lanes.map((lane) => [lane.id, lane]));
  const shape = (id: string) => {
    const road = graph.roads.find((item) => item.id === id)!;
    return roadShape(road, lanes, centreMarking(road, lanes))!;
  };
  return { graph, lanes, shape };
};
const near = (a: number, b: number, within = 1e-6) => Math.abs(a - b) <= within;

describe('a line moved sideways', () => {
  it('goes to the right of travel: south of an eastbound line, east of a northbound one', () => {
    expect(
      offsetLine(
        [
          [0, 0],
          [10, 0],
        ],
        2,
      ),
    ).toEqual([
      [0, 2],
      [10, 2],
    ]);
    const north = offsetLine(
      [
        [0, 0],
        [0, -10],
      ],
      2,
    );
    expect(north[0]![0]).toBeCloseTo(2);
    expect(north[1]![0]).toBeCloseTo(2);
  });

  it('keeps its distance round a bend, with a mitre', () => {
    // East, then south: the right side is the inside of the bend.
    const moved = offsetLine(
      [
        [0, 0],
        [10, 0],
        [10, 10],
      ],
      2,
    );
    expect(moved[0]).toEqual([0, 2]);
    expect(moved[1]![0]).toBeCloseTo(8);
    expect(moved[1]![1]).toBeCloseTo(2);
    expect(moved[2]![0]).toBeCloseTo(8);
    expect(moved[2]![1]).toBeCloseTo(10);
  });

  it('does not spike at a hairpin', () => {
    const moved = offsetLine(
      [
        [0, 0],
        [10, 0],
        [0, 0.01],
      ],
      2,
    );
    for (const point of moved) expect(Math.hypot(point[0] - 10, point[1])).toBeLessThan(15);
  });
});

describe('dashes', () => {
  it('paint and gap by turns from the start, the last one cut where the line ends', () => {
    const cut = dashes(
      [
        [0, 0],
        [20, 0],
      ],
      3,
      6,
    );
    expect(cut).toEqual([
      [
        [0, 0],
        [3, 0],
      ],
      [
        [9, 0],
        [12, 0],
      ],
      [
        [18, 0],
        [20, 0],
      ],
    ]);
  });

  it('carry on round a bend', () => {
    const cut = dashes(
      [
        [0, 0],
        [2, 0],
        [2, 10],
      ],
      3,
      6,
    );
    // The first dash turns the corner: 2 m east, then 1 m south.
    expect(cut[0]).toEqual([
      [0, 0],
      [2, 0],
      [2, 1],
    ]);
    expect(cut.map(lineLength)[0]).toBeCloseTo(3);
  });

  it('are none for no paint or no line', () => {
    expect(dashes([[0, 0]], 3, 6)).toEqual([]);
    expect(
      dashes(
        [
          [0, 0],
          [9, 0],
        ],
        0,
        6,
      ),
    ).toEqual([]);
  });
});

describe('the outline round some points', () => {
  it('leaves out what is inside it', () => {
    const points: Point[] = [
      [0, 0],
      [4, 0],
      [4, 4],
      [0, 4],
      [2, 2],
      [1, 3],
    ];
    const outline = hull(points);
    expect(outline).toHaveLength(4);
    expect(outline).not.toContainEqual([2, 2]);
  });
});

describe('a road’s shape', () => {
  it('tells a two-way road that doubles back on itself from a one-way one (Codex, !114)', () => {
    // East 100 m, then 3 m south, then back west: the road's ends are 3 m apart,
    // so each lane's own heading says nothing about which way it goes.
    const network: RoadNetwork = {
      version: 1,
      bounds: { minX: -50, minY: -50, maxX: 150, maxY: 50 },
      nodes: [
        { id: 'a', position: [0, 0], control: 'none' },
        { id: 'b', position: [0, 3], control: 'none' },
      ],
      roads: [
        {
          id: 'u',
          class: 'local',
          speedLimitKmh: 40,
          fromNodeId: 'a',
          toNodeId: 'b',
          via: [
            [100, 0],
            [100, 3],
          ],
          laneWidthM: 3.5,
          forward: [{}],
          backward: [{}],
        },
      ],
      zones: [],
    };
    const graph = buildLaneGraph(network);
    const lanes = new Map(graph.lanes.map((lane) => [lane.id, lane]));
    const road = graph.roads.find((item) => item.id === 'u')!;
    const sides = roadSides(road, lanes);
    expect(sides.forward).toHaveLength(1);
    expect(sides.backward).toHaveLength(1);
  });

  it('has each direction’s lanes from the middle out, and is as wide as its full lanes', () => {
    const { graph, lanes, shape } = shapesOf(town([{}, {}]));
    const road = graph.roads.find((item) => item.id === 'rw')!;
    const sides = roadSides(road, lanes);
    expect(sides.forward).toHaveLength(2);
    expect(sides.backward).toHaveLength(1);
    // Eastbound keeps to the south of the middle line, the outer lane further south.
    expect(sides.forward[0]!.points[0]![1]).toBeGreaterThan(0);
    expect(sides.forward[1]!.points[0]![1]).toBeGreaterThan(sides.forward[0]!.points[0]![1]);
    expect(sides.backward[0]!.points[0]![1]).toBeLessThan(0);
    const west = shape('rw');
    expect(west.class).toBe('arterial');
    expect(west.right).toBeCloseTo(7);
    expect(west.left).toBeCloseTo(3.5);
    // One line between two lanes going the same way, along the road's whole length.
    expect(west.dividers).toHaveLength(1);
    expect(lineLength(west.dividers[0]!)).toBeCloseTo(lineLength(west.spine), 0);
    // The core's outline is square-ended, 10.5 m across.
    const core = coreOutline(west);
    const ys = core.map((point) => point[1]);
    expect(Math.min(...ys)).toBeCloseTo(-3.5);
    expect(Math.max(...ys)).toBeCloseTo(7);
    // And grows evenly for the sidewalk.
    const grown = coreOutline(west, 2.4).map((point) => point[1]);
    expect(Math.min(...grown)).toBeCloseTo(-5.9);
    expect(Math.max(...grown)).toBeCloseTo(9.4);
  });

  it('keeps its middle line and its core to the full length where a turn bay is only the last metres', () => {
    const plain = shapesOf(town([{}])).shape('rw');
    const { shape, graph, lanes } = shapesOf(town([{ bayLengthM: 30 }, {}]));
    const west = shape('rw');
    // The bay does not shorten the road's middle line (it once did: the centre line stopped at the bay).
    expect(lineLength(west.spine)).toBeCloseTo(lineLength(plain.spine), 3);
    expect(west.centre).toEqual(west.spine);
    // Full lanes: one each way. The bay is a strip of its own, 30 m long.
    expect(west.right).toBeCloseTo(3.5);
    const road = graph.roads.find((item) => item.id === 'rw')!;
    const bay = roadSides(road, lanes).forward.find((lane) => lane.kind === 'turn')!;
    expect(lineLength(bay.points)).toBeCloseTo(30, 0);
    expect(west.lanes).toHaveLength(3);
    // The dashed line beside the bay runs as long as the bay, not the road.
    expect(west.dividers).toHaveLength(1);
    expect(lineLength(west.dividers[0]!)).toBeCloseTo(30, 0);
    // It is the bay's outer edge: 3.5 m south of the middle line.
    for (const point of west.dividers[0]!) expect(point[1]).toBeCloseTo(3.5, 3);
  });

  it('follows the taper: the lane beside a bay moves over before it, and its strip moves with it', () => {
    const { graph, lanes } = shapesOf(town([{ bayLengthM: 30 }, {}]));
    const road = graph.roads.find((item) => item.id === 'rw')!;
    const through = roadSides(road, lanes).forward.find((lane) => lane.kind === 'driving')!;
    // Beside the middle line far from the junction; one lane further out at the stop line.
    expect(through.points[0]![1]).toBeCloseTo(1.75);
    expect(through.points.at(-1)![1]).toBeCloseTo(5.25);
  });

  it('has no middle line on a one-way road, and sits centred on it', () => {
    const network = town();
    network.roads[0] = { ...network.roads[0]!, forward: [{}, {}], backward: [] };
    const west = shapesOf(network).shape('rw');
    expect(west.centre).toBeNull();
    expect(west.left).toBeCloseTo(3.5);
    expect(west.right).toBeCloseTo(3.5);
    expect(west.dividers).toHaveLength(1);
  });
});

describe('a junction’s shape', () => {
  it('is the outline round the ends of its turning paths, paved as its biggest road', () => {
    const { graph } = shapesOf(town());
    const junctions = junctionShapes(graph);
    const centre = junctions.find((junction) => junction.id === 'c')!;
    expect(centre.class).toBe('arterial');
    expect(centre.cap).toBeNull();
    expect(centre.outline.length).toBeGreaterThanOrEqual(4);
    // Every lane that meets here ends on or inside the outline: the roads end against it.
    const xs = centre.outline.map((point) => point[0]);
    const ys = centre.outline.map((point) => point[1]);
    for (const lane of graph.lanes) {
      if (lane.kind === 'connector' || !lane.roadId) continue;
      const end = [lane.points[0]!, lane.points.at(-1)!].sort(
        (a, b) => Math.hypot(...a) - Math.hypot(...b),
      )[0]!;
      expect(end[0]).toBeGreaterThanOrEqual(Math.min(...xs) - 1e-6);
      expect(end[0]).toBeLessThanOrEqual(Math.max(...xs) + 1e-6);
      expect(end[1]).toBeGreaterThanOrEqual(Math.min(...ys) - 1e-6);
      expect(end[1]).toBeLessThanOrEqual(Math.max(...ys) + 1e-6);
    }
  });

  it('is a round cap at a dead end, as wide as the road, whatever bays the road has at its other end', () => {
    const plain = junctionShapes(shapesOf(town()).graph).find((junction) => junction.id === 'w')!;
    // Cars turn back there, so it has a turning path's outline too: all of it under the cap.
    for (const point of plain.outline) {
      expect(Math.hypot(point[0] - plain.cap!.at[0], point[1] - plain.cap!.at[1])).toBeLessThan(
        plain.cap!.radius + 1.5,
      );
    }
    expect(plain.cap!.radius).toBeCloseTo(3.5);
    expect(near(plain.cap!.at[1], 0, 1e-3)).toBe(true);
    // A bay at the junction end begins 170 m away: the cap stays at the dead end.
    const withBay = junctionShapes(shapesOf(town([{ bayLengthM: 30 }, {}])).graph).find(
      (junction) => junction.id === 'w',
    )!;
    expect(withBay.cap!.at[0]).toBeCloseTo(plain.cap!.at[0], 3);
    expect(withBay.cap!.radius).toBeCloseTo(plain.cap!.radius, 3);
  });
});

describe('stop bars', () => {
  const arriving = (network: RoadNetwork) => {
    const { graph, lanes } = shapesOf(network);
    const count = graph.lanes.filter(
      (lane) =>
        lane.kind !== 'connector' && lane.successorIds.some((id) => lanes.get(id)?.nodeId === 'c'),
    ).length;
    return { graph, count };
  };

  it('are none where nobody has to stop', () => {
    expect(stopBars(shapesOf(town()).graph)).toEqual([]);
  });

  it('cross every arriving lane at an all-way stop, a lane wide, where the lane ends', () => {
    const { graph, count } = arriving(town([{}, {}], 'all_way_stop'));
    const bars = stopBars(graph);
    expect(count).toBe(5);
    expect(bars).toHaveLength(count);
    for (const [from, to] of bars)
      expect(Math.hypot(to[0] - from[0], to[1] - from[1])).toBeCloseTo(3.5);
    // Each bar's middle is the end of a lane: where the sim stops the car.
    const ends = graph.lanes
      .filter((lane) => lane.kind !== 'connector')
      .map((lane) => lane.points.at(-1)!);
    for (const [from, to] of bars) {
      const middle: Point = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
      expect(
        ends.some((end) => near(end[0], middle[0], 1e-6) && near(end[1], middle[1], 1e-6)),
      ).toBe(true);
    }
  });

  it('are only on the roads that do not keep going at a two-way stop', () => {
    const { graph } = arriving(town([{}], 'stop', { priorityRoadIds: ['rw', 're'] }));
    const bars = stopBars(graph);
    // North and south stop; east and west keep going.
    expect(bars).toHaveLength(2);
    for (const [from, to] of bars) expect(near(from[1], to[1])).toBe(true);
  });
});

describe('zebra crossings', () => {
  const size = { depth: 3, stripe: 0.6, gap: 0.6, setback: 0.75 };

  it('cross each road at lights, past its stop bar, as wide as its lanes', () => {
    const graph = buildLaneGraph(town([{}], 'signal'));
    const stripes = crosswalks(graph, size);
    // Four roads, each 7 m wide (a lane each way): 6 stripes of 0.6 m with 0.6 m gaps.
    expect(stripes).toHaveLength(4 * 6);
    const lanes = new Map(graph.lanes.map((lane) => [lane.id, lane]));
    const west = graph.roads.find((road) => road.id === 'rw')!;
    const bar = roadSides(west, lanes).forward[0]!.points.at(-1)!;
    // The west road's stripes: between the stop bar and the junction, 3 m deep, across y −3.5…3.5.
    const ours = stripes.filter((stripe) =>
      stripe.every(([x]) => x > bar[0] && x <= bar[0] + 0.75 + 3 + 1e-9),
    );
    expect(ours).toHaveLength(6);
    const xs = ours.flat().map(([x]) => x);
    expect(Math.min(...xs)).toBeCloseTo(bar[0] + 0.75);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(3);
    const ys = ours.flat().map(([, y]) => y);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(-3.5 - 1e-9);
    expect(Math.max(...ys)).toBeLessThanOrEqual(3.5 + 1e-9);
  });

  it('stand clear of the signal’s coloured bar at lights, however deep it is drawn (Codex, !128)', () => {
    const lights = buildLaneGraph(town([{}], 'signal'));
    const lanes = new Map(lights.lanes.map((lane) => [lane.id, lane]));
    const west = lights.roads.find((road) => road.id === 'rw')!;
    const bar = roadSides(west, lanes).forward[0]!.points.at(-1)![0];
    // A signal bar reaching 3.4 m past the stop line (3 points at about 1 point a metre).
    const clear = 3.4 + 0.6;
    const ours = crosswalks(lights, size, clear).filter((stripe) =>
      stripe.every(([x]) => x > bar && x < 0 && Math.abs(x - bar) < clear + 3 + 1e-6),
    );
    const nearest = Math.min(...ours.flat().map(([x]) => x - bar));
    expect(nearest).toBeCloseTo(clear);
    // At a stop sign there is no coloured bar: the design's setback stays.
    const stops = buildLaneGraph(town([{}], 'all_way_stop'));
    const stopsBar = roadSides(
      stops.roads.find((road) => road.id === 'rw')!,
      new Map(stops.lanes.map((lane) => [lane.id, lane])),
    ).forward[0]!.points.at(-1)![0];
    const stopStripes = crosswalks(stops, size, clear).filter((stripe) =>
      stripe.every(([x]) => x > stopsBar && x <= stopsBar + 0.75 + 3 + 1e-9),
    );
    expect(Math.min(...stopStripes.flat().map(([x]) => x - stopsBar))).toBeCloseTo(0.75);
  });

  it('keep the design’s setback where a one-way road only leaves the lights: no bar to clear (Codex, !130)', () => {
    // The west road runs one way, out of the junction: no lane arrives, so no signal bar.
    const lights = buildLaneGraph(town([], 'signal'));
    const lanes = new Map(lights.lanes.map((lane) => [lane.id, lane]));
    const west = lights.roads.find((road) => road.id === 'rw')!;
    const sides = roadSides(west, lanes);
    expect(sides.forward).toHaveLength(0);
    const start = sides.backward[0]!.points[0]![0];
    const clear = 3.4 + 0.6;
    const ours = crosswalks(lights, size, clear).filter((stripe) =>
      stripe.every(([x]) => x > start && x < 0 && Math.abs(x - start) < clear + 3 + 1e-6),
    );
    expect(ours.length).toBeGreaterThan(0);
    expect(Math.min(...ours.flat().map(([x]) => x - start))).toBeCloseTo(0.75);
  });

  it('are at stop signs too, and nowhere without a control', () => {
    expect(crosswalks(buildLaneGraph(town([{}], 'all_way_stop')), size)).toHaveLength(24);
    expect(crosswalks(buildLaneGraph(town([{}], 'none')), size)).toEqual([]);
    expect(crosswalks(buildLaneGraph(town([{}], 'roundabout')), size)).toEqual([]);
  });
});
