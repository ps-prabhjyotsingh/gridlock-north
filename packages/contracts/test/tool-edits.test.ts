import { describe, expect, it } from 'vitest';
import { EditBatchSchema, EditSchema, PriceTableSchema, type PriceTable } from '../src/index';

const square: [number, number][] = [
  [0, 0],
  [100, 0],
  [100, 100],
];

const prices: PriceTable = {
  id: 'ON-v1',
  version: '1.1.0',
  roadBedPerMetre: { local: 3000, collector: 4000, arterial: 4500 },
  lanePerMetre: 700,
  controls: { stop: 2000, all_way_stop: 12000, signal: 300000, roundabout: 1500000 },
  signalPlanChange: 5000,
  refundShare: 0.25,
};

describe('edits for the M2 tools', () => {
  it('set truck bans and no parking on a road, keeping the old fields', () => {
    const edit = { op: 'updateRoad', roadId: 'main', truckBan: true, noParking: false };
    expect(EditSchema.safeParse(edit).success).toBe(true);
    expect(EditSchema.safeParse({ ...edit, truckBan: 'yes' }).success).toBe(false);
  });

  it('replace one road end, or clear it with an empty object', () => {
    const end = {
      op: 'setRoadEnd',
      roadId: 'main',
      end: 'to',
      settings: { crossing: 'crossover', noRightOnRed: true, noLeftTurn: true },
    };
    expect(EditSchema.safeParse(end).success).toBe(true);
    expect(EditSchema.safeParse({ ...end, settings: {} }).success).toBe(true);
    expect(EditSchema.safeParse({ ...end, end: 'middle' }).success).toBe(false);
    expect(EditSchema.safeParse({ ...end, settings: { crossing: 'zebra' } }).success).toBe(false);
  });

  it('replace midblock crossings, without crosswalks between junctions', () => {
    const edit = {
      op: 'setMidblockCrossings',
      roadId: 'elm',
      crossings: [{ kind: 'school_crossing', distanceM: 60 }],
    };
    expect(EditSchema.safeParse(edit).success).toBe(true);
    expect(EditSchema.safeParse({ ...edit, crossings: [] }).success).toBe(true);
    const crosswalk = { ...edit, crossings: [{ kind: 'crosswalk', distanceM: 60 }] };
    expect(EditSchema.safeParse(crosswalk).success).toBe(false);
  });

  it('turn walkers first on or off at a node', () => {
    expect(
      EditSchema.safeParse({ op: 'updateNode', nodeId: 'm', walkersFirst: true }).success,
    ).toBe(true);
    expect(EditSchema.safeParse({ op: 'updateNode', walkersFirst: true }).success).toBe(false);
  });

  it('add, replace and remove speed zones, checking each zone', () => {
    const zone = { id: 'school-zone', polygon: square, limitKmh: 40, schoolTimesOnly: true };
    const batch = [
      { op: 'addSpeedZone', zone },
      { op: 'updateSpeedZone', zone: { ...zone, limitKmh: 30 } },
      { op: 'removeSpeedZone', zoneId: 'school-zone' },
    ];
    expect(EditBatchSchema.safeParse(batch).success).toBe(true);
    const noLimit = { op: 'addSpeedZone', zone: { id: 'z', polygon: square } };
    expect(EditSchema.safeParse(noLimit).success).toBe(false);
  });
});

describe('prices for the M2 tools', () => {
  it('are optional, so the M1 table stays valid', () => {
    expect(PriceTableSchema.safeParse(prices).success).toBe(true);
  });

  it('price rule signs, each crossing kind and both kinds of zone', () => {
    const full = {
      ...prices,
      ruleSign: 400,
      crossings: { crosswalk: 15000, crossover: 60000, school_crossing: 5000 },
      speedZone: 2000,
      schoolZone: 20000,
    };
    expect(PriceTableSchema.safeParse(full).success).toBe(true);
    const missingKind = { ...full, crossings: { crosswalk: 15000, crossover: 60000 } };
    expect(PriceTableSchema.safeParse(missingKind).success).toBe(false);
    expect(PriceTableSchema.safeParse({ ...full, ruleSign: -1 }).success).toBe(false);
  });
});
