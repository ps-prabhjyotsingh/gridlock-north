import { describe, expect, it } from 'vitest';
import { RealMapSchema } from '@gridlock/contracts';
import { extractOf, type RawElement } from '../src/index';
import { AREA, tee } from './helpers';

/** The kind each building gets, in the order drawn. */
const kinds = (result: { map: { scenery: { buildings: { kind: string }[] } } }): string[] =>
  result.map.scenery.buildings.map((building) => building.kind);

describe('buildings', () => {
  it('sorts them by tag, and big homes from small ones by size', () => {
    const result = tee()
      .box(20, { building: 'detached' }, 250, 520, 12, 10)
      .box(21, { building: 'garage' }, 270, 520, 6, 6)
      .box(22, { building: 'residential' }, 300, 520, 20, 20)
      .box(23, { building: 'terrace' }, 340, 520, 60, 12)
      .box(24, { building: 'office' }, 420, 520, 20, 20)
      .box(25, { building: 'warehouse' }, 600, 520, 20, 20)
      .box(26, { building: 'industrial' }, 640, 520, 20, 20)
      .box(27, { building: 'no' }, 680, 520, 20, 20)
      .import();
    expect(kinds(result)).toEqual([
      'house',
      'shed',
      'apartments',
      'house',
      'shop',
      'shop',
      'industrial',
    ]);
    expect(RealMapSchema.safeParse(result.map).success).toBe(true);
  });

  it('reads an untagged building from the land around it, then from its size and place', () => {
    const yes = { building: 'yes' };
    const drawing = (main: string) =>
      tee({ highway: main })
        .box(30, { landuse: 'retail' }, 200, 510, 100, 60)
        .box(31, { landuse: 'religious' }, 300, 510, 100, 60)
        .box(20, yes, 220, 520, 10, 10)
        .box(21, yes, 320, 520, 20, 20)
        .box(22, yes, 370, 520, 10, 10)
        .box(23, yes, 600, 510, 10, 10)
        .box(24, yes, 650, 510, 20, 20)
        .import();
    expect(kinds(drawing('residential'))).toEqual(['shop', 'church', 'house', 'house', 'shop']);
    // A small building right on an arterial is more likely a shop.
    expect(kinds(drawing('secondary'))).toEqual(['shop', 'church', 'house', 'shop', 'shop']);
  });

  it('leaves out buildings beside streets that aren’t on the map', () => {
    const result = tee()
      .node(5, 200, 100)
      .node(6, 400, 100)
      .way(12, [5, 6])
      .box(20, { building: 'house' }, 300, 110, 10, 10)
      .box(21, { building: 'house' }, 300, 510, 10, 10)
      .import();
    expect(kinds(result)).toHaveLength(1);
    expect(result.kinds('note')).toContain('Buildings left out');
  });
});

describe('zones', () => {
  it('puts homes along a road together, apart from the shops, and sizes both', () => {
    const result = tee()
      .box(20, { building: 'house' }, 205, 510, 10, 10)
      .box(21, { building: 'house' }, 220, 510, 10, 10)
      .box(22, { building: 'semidetached_house' }, 235, 510, 15, 10)
      .box(23, { building: 'retail', 'building:levels': '2' }, 280, 480, 15, 15)
      .box(24, { building: 'house' }, 700, 510, 10, 10)
      .box(25, { building: 'shed' }, 720, 510, 5, 5)
      .import();
    expect(result.zones.map((z) => [z.id, z.landUse, z.population, z.jobs])).toEqual([
      ['z-way20', 'residential', 12, 0],
      ['z-way23', 'commercial', 0, 10],
      ['z-way24', 'residential', 3, 0],
    ]);
  });

  it('gives a school its grounds and its name, and its untagged building jobs', () => {
    const result = tee()
      .box(20, { amenity: 'school', name: 'Elm Public School' }, 550, 520, 200, 260)
      .box(21, { building: 'yes' }, 600, 540, 50, 36)
      .import();
    expect(kinds(result)).toEqual(['school']);
    expect(result.zones).toHaveLength(1);
    expect(result.zones[0]).toMatchObject({
      id: 'school-way20',
      name: 'Elm Public School',
      landUse: 'school',
      jobs: 20,
    });
  });

  it('sends no trips from a building far from every street', () => {
    const result = tee().box(20, { building: 'house' }, 200, 800, 10, 10).import();
    expect(kinds(result)).toEqual(['house']);
    expect(result.zones).toHaveLength(0);
    expect(result.kinds('note')).toContain('Buildings without trips');
  });

  it('stands a small one for the rest of the city where a two-way street leaves the map', () => {
    const leaving = (tags = {}) =>
      tee()
        .node(5, 1200, 500)
        .way(12, [3, 5], { name: 'Main St', highway: 'secondary', ...tags })
        .node(6, -100, 500)
        .way(13, [1, 6], { name: 'Main St', highway: 'secondary' })
        .import();
    const outside = leaving().map.network.zones;
    expect(outside).toHaveLength(2);
    expect(outside.every((z) => z.outside && z.population > 0 && z.jobs > 0)).toBe(true);
    const oneWay = leaving({ oneway: 'yes' });
    expect(oneWay.map.network.zones).toHaveLength(1);
    expect(oneWay.kinds('check')).toContain('One-way streets at the edge');
  });
});

describe('parking lots', () => {
  const lot = { amenity: 'parking' };

  it('counts spaces by the tag, else along the aisles, else by area', () => {
    const result = tee()
      .box(20, { ...lot, capacity: '42' }, 210, 520, 40, 40)
      .box(21, lot, 260, 520, 60, 20)
      .node(5, 262, 530)
      .node(6, 317, 530)
      .way(12, [5, 6], { highway: 'service', service: 'parking_aisle' })
      .box(22, lot, 350, 520, 29, 20)
      .box(23, { ...lot, parking: 'underground' }, 400, 520, 29, 20)
      .box(24, { ...lot, parking: 'street_side' }, 440, 510, 30, 3)
      .import();
    const lots = result.map.network.parkingLots!;
    expect(lots.map(({ id, kind, capacity }) => [id, kind, capacity])).toEqual([
      ['lot-way20', 'lot', 42],
      ['lot-way21', 'lot', 40],
      ['lot-way22', 'lot', 20],
      ['lot-way23', 'garage', 20],
    ]);
    // An underground garage isn't drawn.
    expect(result.map.scenery.areas.filter((area) => area.kind === 'parking')).toHaveLength(4);
  });
});

describe('scenery', () => {
  it('draws a lot with many corners whole, in as many as a lot may have', () => {
    const round = Array.from({ length: 90 }, (_, i): [number, number] => {
      const angle = (i / 90) * 2 * Math.PI;
      return [350 + 40 * Math.cos(angle), 560 + 40 * Math.sin(angle)];
    });
    const [lot] = tee()
      .shape(20, { amenity: 'parking' }, ...round)
      .import().map.network.parkingLots!;
    expect(lot!.polygon.length).toBeLessThanOrEqual(64);
    const xs = lot!.polygon.map(([x]) => x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(75);
  });

  it('cuts the ground just past the map’s edge and keeps islands', () => {
    const result = tee()
      .shape(20, {}, [-500, 100], [400, 100], [400, 300], [-500, 300])
      .box(21, {}, 100, 150, 50, 50)
      .multipolygon(1, { natural: 'water' }, [20], [21])
      .import();
    expect(result.map.scenery.areas).toEqual([
      {
        kind: 'water',
        outline: expect.arrayContaining([
          [-40, 100],
          [400, 300],
        ]),
        holes: [expect.arrayContaining([[100, 150]])],
      },
    ]);
  });

  it('draws rail, streams and paths, but not sidewalks or anything in a tunnel', () => {
    const line = (id: number, y: number, tags: Record<string, string>) => ({ id, y, tags });
    const drawing = tee();
    for (const { id, y, tags } of [
      line(40, 100, { railway: 'rail' }),
      line(41, 120, { waterway: 'stream' }),
      line(42, 140, { waterway: 'stream', tunnel: 'culvert' }),
      line(43, 160, { highway: 'footway' }),
      line(44, 180, { highway: 'footway', footway: 'sidewalk' }),
      line(45, 200, { highway: 'service' }),
    ]) {
      drawing.node(id * 10, 200, y).node(id * 10 + 1, 400, y);
      drawing.way(id, [id * 10, id * 10 + 1], {
        ...(tags['highway'] ? {} : { highway: '' }),
        ...tags,
      });
    }
    expect(drawing.import().map.scenery.lines.map((l) => l.kind)).toEqual([
      'rail',
      'stream',
      'footway',
      'driveway',
    ]);
  });
});

describe('the extract', () => {
  it('keeps what the map needs, and no addresses, contacts or business names', () => {
    const corner = (id: number): RawElement => ({ type: 'node', id, lat: 43.5, lon: -79.7 });
    const { ways, nodes } = extractOf(
      [
        ...[1, 2, 3, 4].map(corner),
        {
          type: 'way',
          id: 1,
          nodes: [1, 2, 3, 1],
          tags: {
            building: 'retail',
            name: 'Someone’s Shop',
            phone: '555-0100',
            'addr:housenumber': '1',
          },
        },
        {
          type: 'way',
          id: 2,
          nodes: [1, 2, 3, 1],
          tags: { amenity: 'school', name: 'Elm Public School', website: 'https://example.com' },
        },
        { type: 'way', id: 3, nodes: [4, 1], tags: { barrier: 'fence' } },
      ],
      AREA,
      '2026-12-23',
    );
    expect(ways.map((way) => way.tags)).toEqual([
      { building: 'retail' },
      { amenity: 'school', name: 'Elm Public School' },
    ]);
    expect(nodes.map((node) => node.id)).toEqual([1, 2, 3]);
  });
});
