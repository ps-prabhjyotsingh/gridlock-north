import { describe, expect, it } from 'vitest';
import { blankLotNetwork, blankLotScenario } from '../src/blank-lot';
import { buildLaneGraph } from '../src/network-graph';
import { Session } from '../src/session';

describe('the blank lot (B16)', () => {
  const network = blankLotNetwork();

  it('is 600 m of homes, a school and shops with one main road and no streets', () => {
    expect(network.roads.map((road) => road.id)).toEqual(['main']);
    const uses = network.zones.map((zone) => zone.landUse);
    expect(uses.filter((use) => use === 'residential')).toHaveLength(13);
    expect(uses.filter((use) => use === 'commercial')).toHaveLength(2);
    expect(uses.filter((use) => use === 'school')).toHaveLength(1);
    const total = (key: 'population' | 'jobs') =>
      network.zones.reduce((sum, zone) => sum + zone[key], 0);
    expect(total('population')).toBe(1560);
    expect(total('jobs')).toBe(660);
  });

  it('keeps every zone clear of the main road, with room for streets between them', () => {
    const roadY = network.nodes[0]!.position[1];
    const halfWidth = 2 * 3.5;
    for (const zone of network.zones) {
      for (const [, y] of zone.polygon) expect(y).toBeLessThan(roadY - halfWidth - 10);
    }
    expect(() => buildLaneGraph(network)).not.toThrow();
  });

  it('runs a rush hour from the start, with every zone using the main road', () => {
    const session = new Session(blankLotScenario({ busyness: 3 }));
    while (session.clockS < 7.5 * 3600) session.step();
    const trips = session.demand!.trips;
    expect(trips.filter((trip) => trip.status === 'arrived').length).toBeGreaterThan(0);
    expect(trips.filter((trip) => trip.status === 'cancelled')).toHaveLength(0);
  });
});
