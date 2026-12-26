import { describe, expect, it } from 'vitest';
import {
  FromWorkerMessageSchema,
  RoadNetworkSchema,
  ToWorkerMessageSchema,
  ZoneSchema,
  type NetworkRoad,
  type ParkingLot,
  type RoadNetwork,
  type SpeedZone,
} from '../src/index';

const road = (id: string, from: string, to: string, extra: Partial<NetworkRoad> = {}) => ({
  id,
  class: 'local' as const,
  speedLimitKmh: 40,
  fromNodeId: from,
  toNodeId: to,
  laneWidthM: 3.5,
  forward: [{}],
  backward: [{}],
  ...extra,
});

const square: [number, number][] = [
  [0, 0],
  [100, 0],
  [100, 100],
];

/** A signal at m where a two-way main road meets a one-way side road arriving from the south. */
function town(extra: Partial<RoadNetwork> = {}): RoadNetwork {
  return {
    version: 1,
    bounds: { minX: 0, minY: 0, maxX: 200, maxY: 200 },
    nodes: [
      { id: 'w', position: [0, 100], control: 'none' },
      { id: 'm', position: [100, 100], control: 'signal' },
      { id: 's', position: [100, 200], control: 'none' },
    ],
    roads: [
      road('main', 'w', 'm', { class: 'collector', speedLimitKmh: 50 }),
      road('side', 's', 'm', { backward: [] }),
    ],
    zones: [
      {
        id: 'plaza',
        landUse: 'commercial',
        polygon: square,
        population: 0,
        jobs: 40,
      },
    ],
    ...extra,
  };
}

function issues(network: unknown): string[] {
  const result = RoadNetworkSchema.safeParse(network);
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
}

const lot: ParkingLot = { id: 'p1', kind: 'lot', polygon: square, capacity: 60 };

describe('map features', () => {
  it('are optional, so M1 networks stay valid', () => {
    expect(issues(town())).toEqual([]);
  });

  it('put names, truck bans, no parking, crossings and turn rules on roads', () => {
    const network = town({
      roads: [
        road('main', 'w', 'm', {
          class: 'collector',
          name: 'Main Street',
          truckBan: true,
          noParking: true,
          toEnd: { crossing: 'crosswalk', noRightOnRed: true, noLeftTurn: true },
          fromEnd: { crossing: 'school_crossing' },
          midblockCrossings: [
            { kind: 'crossover', distanceM: 45 },
            { kind: 'school_crossing', distanceM: 70 },
          ],
        }),
        road('side', 's', 'm', { backward: [], toEnd: { noLeftTurn: true } }),
      ],
    });
    expect(issues(network)).toEqual([]);
  });

  it('keep crosswalks at junctions and distances positive', () => {
    const midblockCrosswalk: unknown = town({
      roads: [
        { ...road('main', 'w', 'm'), midblockCrossings: [{ kind: 'crosswalk', distanceM: 40 }] },
        road('side', 's', 'm', { backward: [] }),
      ] as NetworkRoad[],
    });
    expect(issues(midblockCrosswalk)).not.toEqual([]);
    const atZero = town({
      roads: [
        road('main', 'w', 'm', { midblockCrossings: [{ kind: 'crossover', distanceM: 0 }] }),
        road('side', 's', 'm', { backward: [] }),
      ],
    });
    expect(issues(atZero)).not.toEqual([]);
  });

  it('keep midblock crossings inside the road, one per place, bends included', () => {
    const withCrossings = (distances: number[], via?: [number, number][]) =>
      town({
        roads: [
          road('main', 'w', 'm', {
            ...(via ? { via } : {}),
            midblockCrossings: distances.map((distanceM) => ({ kind: 'crossover', distanceM })),
          }),
          road('side', 's', 'm', { backward: [] }),
        ],
      });
    // main runs 100 m straight from w to m.
    expect(issues(withCrossings([99.5]))).toEqual([]);
    expect(issues(withCrossings([100]))).toEqual(['Crossing past the end of road "main"']);
    expect(issues(withCrossings([40, 40]))).toEqual(['Two crossings in one place on road "main"']);
    // Bent through (50, 50), it runs about 141 m.
    expect(issues(withCrossings([130], [[50, 50]]))).toEqual([]);
    expect(issues(withCrossings([142], [[50, 50]]))).toEqual([
      'Crossing past the end of road "main"',
    ]);
  });

  it('refuse turn rules where no lanes arrive', () => {
    const noLeft = town({
      roads: [
        road('main', 'w', 'm'),
        road('side', 's', 'm', { backward: [], fromEnd: { noLeftTurn: true } }),
      ],
    });
    expect(issues(noLeft)).toEqual(['No lanes of one-way road "side" arrive at its from node']);
    const s = town().nodes[2]!;
    const atSignal = town({
      nodes: [...town().nodes.slice(0, 2), { ...s, control: 'signal' }],
      roads: [
        road('main', 'w', 'm'),
        road('side', 's', 'm', { backward: [], fromEnd: { noRightOnRed: true } }),
      ],
    });
    expect(issues(atSignal)).toEqual(['No lanes of one-way road "side" arrive at its from node']);
    const crossingOnly = town({
      roads: [
        road('main', 'w', 'm'),
        road('side', 's', 'm', { backward: [], fromEnd: { crossing: 'crossover' } }),
      ],
    });
    expect(issues(crossingOnly)).toEqual([]);
  });

  it('keep no right on red to signals', () => {
    const network = town({
      roads: [
        road('main', 'w', 'm', {
          toEnd: { noRightOnRed: true },
          fromEnd: { noRightOnRed: true, noLeftTurn: true },
        }),
        road('side', 's', 'm', { backward: [] }),
      ],
    });
    expect(issues(network)).toEqual(['Only signal nodes have noRightOnRed, and node "w" has none']);
  });

  it('take walkers first on junctions, and drive-thrus on zones', () => {
    const network = town();
    network.nodes[1] = { ...network.nodes[1]!, walkersFirst: true };
    network.zones[0] = { ...network.zones[0]!, driveThru: { queueCars: 6 } };
    expect(issues(network)).toEqual([]);
    network.zones[0] = { ...network.zones[0]!, driveThru: { queueCars: 0 } };
    expect(issues(network)).not.toEqual([]);
  });
});

describe('speed zones', () => {
  const zone = (extra: Partial<SpeedZone>): SpeedZone => ({ id: 'z1', polygon: square, ...extra });

  it('take a limit, a school-times limit, or only the community safety label', () => {
    expect(issues(town({ speedZones: [zone({ limitKmh: 40 })] }))).toEqual([]);
    expect(issues(town({ speedZones: [zone({ limitKmh: 40, schoolTimesOnly: true })] }))).toEqual(
      [],
    );
    expect(issues(town({ speedZones: [zone({ communitySafety: true })] }))).toEqual([]);
  });

  it('need a limit or the label, and a limit for school times', () => {
    expect(issues(town({ speedZones: [zone({})] }))).toEqual([
      'A speed zone needs a limit or the community safety label',
    ]);
    expect(
      issues(town({ speedZones: [zone({ communitySafety: true, schoolTimesOnly: true })] })),
    ).toEqual(['A school zone needs a limit']);
  });

  it('have unique ids', () => {
    const twice = [zone({ limitKmh: 40 }), zone({ limitKmh: 30 })];
    expect(issues(town({ speedZones: twice }))).toEqual(['Duplicate id "z1"']);
  });
});

describe('parking lots', () => {
  it('may serve a zone and name their entrance road', () => {
    const served = { ...lot, kind: 'garage' as const, zoneId: 'plaza', entranceRoadId: 'main' };
    expect(issues(town({ parkingLots: [lot, { ...served, id: 'p2' }] }))).toEqual([]);
  });

  it('refuse unknown zones and roads, duplicate ids and no capacity', () => {
    const bad = { ...lot, zoneId: 'mall', entranceRoadId: 'elm' };
    expect(issues(town({ parkingLots: [bad] }))).toEqual([
      'Unknown zone "mall"',
      'Unknown road "elm"',
    ]);
    expect(issues(town({ parkingLots: [lot, lot] }))).toEqual(['Duplicate id "p1"']);
    expect(issues(town({ parkingLots: [{ ...lot, capacity: 0 }] }))).not.toEqual([]);
  });

  it('can be inspected for how full they are', () => {
    const ask = { type: 'inspect', requestId: 'i1', target: { kind: 'lot', lotId: 'p1' } };
    expect(ToWorkerMessageSchema.safeParse(ask).success).toBe(true);
    const answer = {
      type: 'inspected',
      requestId: 'i1',
      tick: 50,
      result: { kind: 'lot', lotId: 'p1', capacity: 60, occupied: 41 },
    };
    expect(FromWorkerMessageSchema.safeParse(answer).success).toBe(true);
    const full = { ...answer, result: { ...answer.result, occupied: 60 } };
    expect(FromWorkerMessageSchema.safeParse(full).success).toBe(true);
    const over = { ...answer, result: { ...answer.result, occupied: 61 } };
    expect(FromWorkerMessageSchema.safeParse(over).success).toBe(false);
    const none = { ...answer, result: { ...answer.result, capacity: 0, occupied: 0 } };
    expect(FromWorkerMessageSchema.safeParse(none).success).toBe(false);
  });

  it('may say how many drivers are looking for a spot there', () => {
    const lotResult = { kind: 'lot', lotId: 'p1', capacity: 60, occupied: 60 };
    const answer = { type: 'inspected', requestId: 'i1', tick: 50, result: lotResult };
    const looking = (lookingForParking: unknown) =>
      FromWorkerMessageSchema.safeParse({
        ...answer,
        result: { ...lotResult, lookingForParking },
      }).success;
    expect(looking(4)).toBe(true);
    expect(looking(0)).toBe(true);
    expect(looking(-1)).toBe(false);
    expect(looking(1.5)).toBe(false);
  });
});

describe('zone names', () => {
  it('are optional, for trip ends and responder bases', () => {
    const zone = {
      id: 'hospital-1',
      landUse: 'hospital',
      polygon: [
        [0, 0],
        [40, 0],
        [40, 40],
      ],
      population: 0,
      jobs: 300,
    };
    expect(ZoneSchema.safeParse(zone).success).toBe(true);
    expect(ZoneSchema.safeParse({ ...zone, name: 'Elmvale General' }).success).toBe(true);
    expect(ZoneSchema.safeParse({ ...zone, name: '' }).success).toBe(false);
    expect(ZoneSchema.safeParse({ ...zone, name: '   ' }).success).toBe(false);
    expect(ZoneSchema.safeParse({ ...zone, name: 'x'.repeat(81) }).success).toBe(false);
  });
});

describe('refusals and loading', () => {
  const refused = { type: 'editRejected', requestId: 'q1', reason: 'road_too_short', editIndex: 0 };

  it('place a refusal on the map when it has a place', () => {
    expect(FromWorkerMessageSchema.safeParse(refused).success).toBe(true);
    expect(
      FromWorkerMessageSchema.safeParse({ ...refused, conflictPoint: [426, 640] }).success,
    ).toBe(true);
    expect(FromWorkerMessageSchema.safeParse({ ...refused, conflictPoint: [426] }).success).toBe(
      false,
    );
    expect(
      FromWorkerMessageSchema.safeParse({ ...refused, conflictPoint: { x: 426, y: 640 } }).success,
    ).toBe(false);
  });

  it('report load progress in two steps', () => {
    for (const step of ['roads', 'traffic']) {
      expect(FromWorkerMessageSchema.safeParse({ type: 'loadProgress', step }).success).toBe(true);
    }
    expect(FromWorkerMessageSchema.safeParse({ type: 'loadProgress', step: 'cars' }).success).toBe(
      false,
    );
    expect(FromWorkerMessageSchema.safeParse({ type: 'loadProgress' }).success).toBe(false);
  });
});
