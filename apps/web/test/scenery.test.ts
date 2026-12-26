import type { LaneGraph, Point } from '@gridlock/contracts';
import { describe, expect, it } from 'vitest';
import {
  clearOfRoads,
  insideOutline,
  offPaving,
  plotOf,
  seeded,
  segmentDistance,
  streetTrees,
  zoneScenery,
} from '../src/rendering/scenery';

// The toy town between the streets (B28): made up for drawing from each
// zone's id, the same every time.

type Zone = LaneGraph['zones'][number];

/** A zone 95 m by 37.5 m, 15 m north of an east–west street along y = 0. */
const zone = (landUse: Zone['landUse'], id = 'z1'): Zone => ({
  id,
  landUse,
  polygon: [
    [15, -52.5],
    [110, -52.5],
    [110, -15],
    [15, -15],
  ],
  population: 75,
  jobs: 0,
});
const street: Point[] = [
  [0, 0],
  [125, 0],
];
const inZone = (point: Point, slack = 0) =>
  point[0] >= 15 - slack &&
  point[0] <= 110 + slack &&
  point[1] >= -52.5 - slack &&
  point[1] <= -15 + slack;

describe('the seeded generator', () => {
  it('gives the same numbers for the same seed, between 0 and 1', () => {
    const a = seeded('zone-7');
    const b = seeded('zone-7');
    const first = Array.from({ length: 50 }, () => a());
    expect(Array.from({ length: 50 }, () => b())).toEqual(first);
    for (const value of first) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
    // Not all alike, and another seed is another town.
    expect(new Set(first).size).toBeGreaterThan(40);
    expect(seeded('zone-8')()).not.toBe(first[0]);
  });
});

describe('a zone as a plot', () => {
  it('fronts the long side nearer a street, and measures back from it', () => {
    const plot = plotOf(zone('residential'), [street])!;
    expect(plot.along).toBeCloseTo(95);
    expect(plot.deep).toBeCloseTo(37.5);
    expect(plot.street).toBeCloseTo(15);
    // The front is the south side; going back is going north.
    expect(plot.at(0, 0)[1]).toBeCloseTo(-15);
    expect(plot.at(0, 10)[1]).toBeCloseTo(-25);
    expect(plot.at(95, 37.5)[1]).toBeCloseTo(-52.5);
    // And the other way round with the street on the far side.
    const far = plotOf(zone('residential'), [
      [
        [0, -67.5],
        [125, -67.5],
      ],
    ])!;
    expect(far.at(0, 0)[1]).toBeCloseTo(-52.5);
    expect(far.at(0, 10)[1]).toBeCloseTo(-42.5);
  });

  it('is none for a zone with no size', () => {
    const flat: Zone = {
      ...zone('park'),
      polygon: [
        [0, 0],
        [0, 0],
        [0, 0],
      ],
    };
    expect(plotOf(flat, [street])).toBeNull();
  });
});

describe('what stands on a zone', () => {
  it('is the same every time, and another zone’s is its own', () => {
    const once = zoneScenery([zone('residential')], [street]);
    expect(zoneScenery([zone('residential')], [street])).toEqual(once);
    const other = zoneScenery([zone('residential', 'z2')], [street]);
    expect(other.buildings.map((building) => building.roofColor)).not.toEqual(
      once.buildings.map((building) => building.roofColor),
    );
  });

  it('homes: a row of gabled houses on their lots, a lawn, and trees in the gardens behind', () => {
    const town = zoneScenery([zone('residential')], [street]);
    // A lot is about 13 m of the 95 m front.
    expect(town.buildings.length).toBeGreaterThanOrEqual(6);
    expect(town.buildings.length).toBeLessThanOrEqual(8);
    for (const house of town.buildings) {
      expect(house.roof.every((point) => inZone(point))).toBe(true);
      expect(house.slope).toHaveLength(4);
      expect(house.ridge).toHaveLength(2);
      // The houses stand toward the street; the gardens are behind them.
      expect(Math.max(...house.roof.map((point) => point[1]))).toBeGreaterThan(-25);
    }
    expect(town.patches[0]!.outline.every((point) => inZone(point))).toBe(true);
    expect(town.trees.length).toBeGreaterThan(0);
    for (const tree of town.trees) {
      expect(inZone(tree.at)).toBe(true);
      expect(tree.at[1]).toBeLessThan(-25);
    }
    expect(town.cars).toEqual([]);
  });

  it('shops: a terrace to the street with awnings over it, and a lot of stalls and parked cars behind', () => {
    const town = zoneScenery([zone('commercial')], [street]);
    expect(town.buildings.length).toBeGreaterThanOrEqual(5);
    for (const shop of town.buildings) {
      expect(shop.roof.every((point) => inZone(point, 0.01))).toBe(true);
      expect(shop.parapet).toHaveLength(4);
      expect(shop.units!.length).toBeGreaterThan(0);
      // The awning hangs out past the shopfront toward the street (south here), under a metre,
      // and tucks a little under the roof's edge.
      const front = Math.max(...shop.roof.map((point) => point[1]));
      const awning = shop.awning!.map((point) => point[1]);
      expect(Math.max(...awning)).toBeGreaterThan(front);
      expect(Math.max(...awning)).toBeLessThan(front + 1);
      expect(Math.min(...awning)).toBeGreaterThan(front - 1);
    }
    // The lot is behind the shops, with cars in about half its stalls.
    const stalls = town.lines.length;
    expect(stalls).toBeGreaterThan(20);
    expect(town.cars.length).toBeGreaterThan(stalls * 0.25);
    expect(town.cars.length).toBeLessThan(stalls * 0.75);
    for (const car of town.cars) {
      expect(car.outline.every((point) => inZone(point))).toBe(true);
      expect(Math.max(...car.outline.map((point) => point[1]))).toBeLessThan(-28);
    }
    // The forecourt runs from the shopfronts toward the street, and stops short of its sidewalk.
    const forecourt = town.patches[0]!.outline.map((point) => point[1]);
    expect(Math.max(...forecourt)).toBeCloseTo(-15 + 8.5);
    expect(Math.max(...forecourt)).toBeLessThan(-6);
  });

  it('a park is grass and trees, with nothing built', () => {
    const town = zoneScenery([zone('park')], [street]);
    expect(town.buildings).toEqual([]);
    expect(town.patches).toHaveLength(1);
    expect(town.trees.length).toBeGreaterThan(8);
    for (const tree of town.trees) expect(inZone(tree.at)).toBe(true);
  });

  it.each(['industrial', 'depot', 'school', 'hospital', 'fire_station'] as const)(
    'a %s zone has its building inside it',
    (landUse) => {
      const town = zoneScenery([zone(landUse)], [street]);
      expect(town.buildings.length).toBeGreaterThanOrEqual(1);
      for (const building of town.buildings) {
        expect(building.roof.every((point) => inZone(point))).toBe(true);
        // The wall shows below and to the right of the roof, never above or to the left.
        const roofTop = Math.min(...building.roof.map((point) => point[1]));
        const roofLeft = Math.min(...building.roof.map((point) => point[0]));
        expect(Math.min(...building.wall.map((point) => point[1]))).toBeCloseTo(roofTop);
        expect(Math.min(...building.wall.map((point) => point[0]))).toBeCloseTo(roofLeft);
        expect(Math.max(...building.wall.map((point) => point[1]))).toBeGreaterThan(
          Math.max(...building.roof.map((point) => point[1])),
        );
      }
    },
  );

  it('lists buildings from the far side of the map to the near', () => {
    const north: Zone = {
      ...zone('residential', 'north'),
      polygon: zone('residential').polygon.map(([x, y]) => [x, y - 200]),
    };
    const town = zoneScenery([zone('residential', 'south'), north], [street]);
    const souths = town.buildings.map((building) =>
      Math.max(...building.roof.map((point) => point[1])),
    );
    expect(souths).toEqual([...souths].sort((a, b) => a - b));
  });
});

describe('street trees', () => {
  const edge = (klass: 'local' | 'collector' | 'arterial', length = 125) => ({
    spine: [
      [0, 0],
      [length, 0],
    ] as Point[],
    left: 3.5,
    right: 3.5,
    class: klass,
  });

  it('stand in the sidewalk on both sides, evenly, clear of each end’s junction', () => {
    const trees = streetTrees([edge('local')]);
    // 9 m clear at each end, then every 20 m: 6 a side.
    expect(trees).toHaveLength(12);
    const south = trees.filter((tree) => tree.at[1] > 0);
    expect(south).toHaveLength(6);
    for (const tree of south) expect(tree.at[1]).toBeCloseTo(3.5 + 1.15);
    for (const tree of trees) {
      expect(tree.at[0]).toBeGreaterThanOrEqual(9);
      expect(tree.at[0]).toBeLessThanOrEqual(125 - 9);
    }
    const xs = south.map((tree) => tree.at[0]).sort((a, b) => a - b);
    expect(xs[1]! - xs[0]!).toBeCloseTo(20);
  });

  it('are closer together and smaller on a big road, and keep further from its junctions', () => {
    const trees = streetTrees([edge('arterial')]);
    const south = trees.filter((tree) => tree.at[1] > 0).sort((a, b) => a.at[0] - b.at[0]);
    expect(south[0]!.at[0]).toBeCloseTo(16);
    expect(south[1]!.at[0] - south[0]!.at[0]).toBeCloseTo(12);
    expect(south[0]!.radius).toBeCloseTo(1.9);
    expect(streetTrees([edge('local')])[0]!.radius).toBeGreaterThan(1.9);
  });

  it('are none on a road too short to clear its junctions', () => {
    expect(streetTrees([edge('arterial', 30)])).toEqual([]);
  });

  it('give way where a lane has taken their place: a turn bay, or another road', () => {
    const trees = streetTrees([edge('local')]);
    const lanes = [
      { points: street.map(([x, y]): Point => [x, y + 1.75]), width: 3.5 },
      { points: street.map(([x, y]): Point => [x, y - 1.75]), width: 3.5 },
    ];
    // Beside their own road's lanes they all stay: they stand in its sidewalk.
    expect(offPaving(trees, lanes, [])).toHaveLength(trees.length);
    // A bay on the south side, for the last 40 m: the trees it covers are gone.
    const bay = {
      points: [
        [85, 5.25],
        [125, 5.25],
      ] as Point[],
      width: 3.5,
    };
    const kept = offPaving(trees, [...lanes, bay], []);
    expect(kept.length).toBeLessThan(trees.length);
    expect(kept.some((tree) => tree.at[1] > 0 && tree.at[0] > 85)).toBe(false);
    expect(kept.filter((tree) => tree.at[1] < 0)).toHaveLength(6);
  });
});

describe('making way for a road', () => {
  it('measures between segments: none where they cross', () => {
    expect(segmentDistance([0, 0], [10, 0], [5, -5], [5, 5])).toBe(0);
    expect(segmentDistance([0, 0], [10, 0], [0, 3], [10, 3])).toBeCloseTo(3);
    expect(segmentDistance([0, 0], [10, 0], [13, 4], [20, 4])).toBeCloseTo(5);
  });

  it('knows what is inside an outline', () => {
    const square: Point[] = [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
    ];
    expect(insideOutline([5, 5], square)).toBe(true);
    expect(insideOutline([15, 5], square)).toBe(false);
  });

  /** A north–south road built through the zone at x = 60, a lane each way. */
  const through = [
    {
      points: [
        [58.25, -70],
        [58.25, 0],
      ] as Point[],
      width: 3.5,
    },
    {
      points: [
        [61.75, 0],
        [61.75, -70],
      ] as Point[],
      width: 3.5,
    },
  ];
  /** How far a point is from the new road's middle line. */
  const fromRoad = (point: Point) => Math.abs(point[0] - 60);

  it('takes away the houses a road built through a block would run over, and leaves the rest', () => {
    const town = zoneScenery([zone('residential')], [street]);
    const cleared = clearOfRoads(town, through, [], 2.4);
    expect(cleared.buildings.length).toBeLessThan(town.buildings.length);
    expect(cleared.buildings.length).toBeGreaterThanOrEqual(town.buildings.length - 2);
    // What is left is clear of the road and its sidewalk: 3.5 m of lanes and 2.4 m of sidewalk each side.
    for (const house of cleared.buildings) {
      for (const point of house.wall) expect(fromRoad(point)).toBeGreaterThan(3.5 + 2.4);
    }
    // And every house that went was in its way.
    for (const house of town.buildings) {
      if (cleared.buildings.includes(house)) continue;
      expect(Math.min(...house.wall.map(fromRoad))).toBeLessThanOrEqual(3.5 + 2.4 + 0.5);
    }
    // Garden trees keep off its sidewalk too.
    for (const tree of cleared.trees) expect(fromRoad(tree.at)).toBeGreaterThan(3.5 + 2.4);
    // The ground stays as it is: the road is drawn over it.
    expect(cleared.patches).toBe(town.patches);
    expect(cleared.lines).toBe(town.lines);
  });

  it('takes the parked cars and the shop a road through a terrace and its lot would run over', () => {
    const town = zoneScenery([zone('commercial')], [street]);
    const cleared = clearOfRoads(town, through, [], 2.4);
    expect(cleared.buildings.length).toBeLessThan(town.buildings.length);
    expect(cleared.cars.length).toBeLessThan(town.cars.length);
    for (const car of cleared.cars) {
      for (const point of car.outline) expect(fromRoad(point)).toBeGreaterThan(3.5 + 2.4);
    }
  });

  it('changes nothing where no road comes near', () => {
    const town = zoneScenery([zone('residential')], [street]);
    const lanes = [
      { points: street.map(([x, y]): Point => [x, y + 1.75]), width: 3.5 },
      { points: street.map(([x, y]): Point => [x, y - 1.75]), width: 3.5 },
    ];
    const cleared = clearOfRoads(town, lanes, [], 2.4);
    expect(cleared.buildings).toEqual(town.buildings);
    expect(cleared.trees).toEqual(town.trees);
  });

  it('takes what stands in a junction’s paved middle, or on its sidewalk', () => {
    const town = zoneScenery([zone('residential')], [street]);
    // A junction's middle over the west end of the row.
    const middle: Point[] = [
      [10, -40],
      [40, -40],
      [40, -10],
      [10, -10],
    ];
    const cleared = clearOfRoads(town, [], [middle], 2.4);
    expect(cleared.buildings.length).toBeLessThan(town.buildings.length);
    for (const house of cleared.buildings) {
      for (const point of house.wall) expect(insideOutline(point, middle)).toBe(false);
    }
    for (const tree of cleared.trees) expect(insideOutline(tree.at, middle)).toBe(false);
  });
});
