import type { NetworkNode, NetworkRoad, Point, RealMap, Zone } from '@gridlock/contracts';
import { importArea, type Area, type Flag, type Gateway, type OsmExtract } from '../src/index';
import type { OsmMember, Tags } from '../src/extract';
import { projectionOf } from '../src/project';

/** A made-up area about 1 km across. */
export const AREA: Area = {
  id: 'test',
  name: 'Test',
  south: 43.5,
  west: -79.7,
  north: 43.509,
  east: -79.6876,
};
const { widthM, heightM } = projectionOf(AREA);

/** An extract drawn in game metres. */
export class Drawing {
  private readonly extract: OsmExtract = {
    attribution: '© OpenStreetMap contributors',
    licence: 'ODbL-1.0',
    areaId: AREA.id,
    downloaded: '2026-12-22',
    nodes: [],
    ways: [],
    relations: [],
  };

  node(id: number, x: number, y: number, tags?: Tags): this {
    const node = {
      id,
      lat: AREA.north - (y / heightM) * (AREA.north - AREA.south),
      lon: AREA.west + (x / widthM) * (AREA.east - AREA.west),
    };
    this.extract.nodes.push(tags ? { ...node, tags } : node);
    return this;
  }

  way(id: number, nodes: number[], tags: Tags = {}): this {
    this.extract.ways.push({ id, nodes, tags: { highway: 'residential', ...tags } });
    return this;
  }

  /** A closed outline, such as a building's, with corners of its own. */
  shape(id: number, tags: Tags, ...corners: Point[]): this {
    const ids = corners.map((_, i) => id * 100 + i);
    corners.forEach(([x, y], i) => this.node(ids[i]!, x, y));
    this.extract.ways.push({ id, nodes: [...ids, ids[0]!], tags });
    return this;
  }

  /** A `w` × `h` m building or lot with its north-west corner at (x, y). */
  box(id: number, tags: Tags, x: number, y: number, w: number, h: number): this {
    return this.shape(id, tags, [x, y], [x + w, y], [x + w, y + h], [x, y + h]);
  }

  multipolygon(id: number, tags: Tags, outer: number[], inner: number[]): this {
    const member = (role: string) => (ref: number) => ({ type: 'way' as const, ref, role });
    const members = [...outer.map(member('outer')), ...inner.map(member('inner'))];
    this.extract.relations.push({ id, members, tags: { type: 'multipolygon', ...tags } });
    return this;
  }

  rule(id: number, restriction: string, from: number, via: number, to: number): this {
    const members: OsmMember[] = [
      { type: 'way', ref: from, role: 'from' },
      { type: 'node', ref: via, role: 'via' },
      { type: 'way', ref: to, role: 'to' },
    ];
    this.extract.relations.push({ id, members, tags: { type: 'restriction', restriction } });
    return this;
  }

  import(area: Partial<Area> = {}): Imported {
    const { map, gateways, flags } = importArea(this.extract, { ...AREA, ...area });
    return new Imported(map, gateways, flags);
  }
}

export class Imported {
  constructor(
    readonly map: RealMap,
    readonly gateways: Gateway[],
    readonly flags: Flag[],
  ) {}

  get roads(): NetworkRoad[] {
    return this.map.network.roads;
  }

  /** The zones on the map, without the rest of the city. */
  get zones(): Zone[] {
    return this.map.network.zones.filter((zone) => !zone.outside);
  }

  node(id: number): NetworkNode {
    const node = this.map.network.nodes.find((n) => n.id === `n${id}`);
    if (!node) throw new Error(`No node n${id}`);
    return node;
  }

  /** The road between two OpenStreetMap nodes, whichever way it runs. */
  road(a: number, b: number): NetworkRoad {
    const ends = [`n${a}`, `n${b}`];
    const road = this.roads.find((r) => ends.includes(r.fromNodeId) && ends.includes(r.toNodeId));
    if (!road) throw new Error(`No road between n${a} and n${b}`);
    return road;
  }

  /** The lanes arriving at `at` from `from`, as `left+through` and `left@30` for a bay. */
  arriving(from: number, at: number): string[] {
    const road = this.road(from, at);
    const lanes = road.toNodeId === `n${at}` ? road.forward : road.backward;
    return lanes.map(
      (lane) =>
        (lane.arrows?.join('+') ?? 'any') +
        (lane.bayLengthM === undefined ? '' : `@${Math.round(lane.bayLengthM)}`),
    );
  }

  kinds(level?: Flag['level']): string[] {
    return this.flags.filter((f) => level === undefined || f.level === level).map((f) => f.kind);
  }
}

/** Main St running east–west (nodes 1, 2, 3) with Side St going south from the middle (2, 4). */
export function tee(main: Tags = {}, side: Tags = {}): Drawing {
  return new Drawing()
    .node(1, 200, 500)
    .node(2, 500, 500)
    .node(3, 800, 500)
    .node(4, 500, 800)
    .way(10, [1, 2, 3], { name: 'Main St', lanes: '2', ...main })
    .way(11, [2, 4], { name: 'Side St', lanes: '2', ...side });
}
