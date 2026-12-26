import type { Point, RoadClass } from '@gridlock/contracts';
import { distance, pointAt, polylineLength } from '@gridlock/geometry';
import type { Area } from './areas';
import { STREET, type OsmExtract, type OsmWay, type Tags } from './extract';
import { projectionOf } from './project';
import type { Report } from './report';
import {
  defaultLayout,
  isClosed,
  noParking,
  noTrucks,
  roadClassOf,
  speedLimitOf,
  taggedLayout,
  turnLanes,
  type Layout,
} from './tags';

// From an extract to streets: pieces of OpenStreetMap ways, cut at the map's
// edge and at junctions, then joined end to end into one street between each
// pair of junctions.

/** A point on a street. Ways that share an OpenStreetMap node share its vertex. */
export interface Vertex {
  /** `n<node>`, `ring<way>`, `d<node>` (a driveway's end) or `e<inside>-<outside>` (the map's edge). */
  key: string;
  at: Point;
  tags: Tags;
  /** Where the street leaves the map. */
  edge?: boolean;
  /** A roundabout drawn as a ring, collapsed to its middle: the ring's radius. */
  ringRadiusM?: number;
}

/** A stretch of one way, in the direction of the street it is part of. */
export interface Span {
  wayId: number;
  /** The way runs against the street. */
  reversed: boolean;
  vertices: Vertex[];
  /** Lanes along the street and against it. */
  forward: number;
  backward: number;
  centre: boolean;
  forwardTurns?: ReturnType<typeof turnLanes>;
  backwardTurns?: ReturnType<typeof turnLanes>;
  name?: string;
  class: RoadClass;
  speedLimitKmh: number;
  noTrucks: boolean;
  noParking: boolean;
  /** The way into a lot whose entrance has lights. */
  driveway: boolean;
}

/** Everything between two junctions, dead ends or map edges. */
export type Street = Span[];

export const spanPoints = (span: Span): Point[] => span.vertices.map((v) => v.at);
export const spanLength = (span: Span): number => polylineLength(spanPoints(span));

export function reverseSpan(span: Span): Span {
  return {
    ...span,
    reversed: !span.reversed,
    vertices: [...span.vertices].reverse(),
    forward: span.backward,
    backward: span.forward,
    forwardTurns: span.backwardTurns,
    backwardTurns: span.forwardTurns,
  };
}

/** How much of a driveway joins the map, room for a few cars to wait. */
const DRIVEWAY_M = 40;
const MIN_DRIVEWAY_M = 15;
const DRIVEWAY_LIMIT_KMH = 20;

export interface StreetMap {
  streets: Street[];
  widthM: number;
  heightM: number;
}

export function streetsOf(extract: OsmExtract, area: Area, report: Report): StreetMap {
  const { toGame, widthM, heightM } = projectionOf(area);
  const nodes = new Map(extract.nodes.map((node) => [node.id, node]));
  const streetWays = extract.ways.filter((way) => keepStreet(way, report));
  const layouts = layoutsOf(streetWays, report);

  const vertices = new Map<number, Vertex>();
  const vertexOf = (id: number): Vertex => {
    let vertex = vertices.get(id);
    if (!vertex) {
      const node = nodes.get(id);
      if (!node) throw new Error(`The extract has no node ${id}`);
      vertex = { key: `n${id}`, at: toGame(node.lon, node.lat), tags: node.tags ?? {} };
      vertices.set(id, vertex);
    }
    return vertex;
  };
  const inside = ({ at }: Vertex): boolean =>
    at[0] >= 0 && at[0] <= widthM && at[1] >= 0 && at[1] <= heightM;

  // Roundabout rings become one junction at their middle.
  const rings = streetWays.filter((way) => isRing(way));
  collapseRings(rings, vertexOf, vertices);

  const spans: Span[] = [];
  const spanOf = (way: OsmWay, line: Vertex[], layout: Layout, driveway: boolean): Span => {
    const span: Span = {
      wayId: way.id,
      reversed: false,
      vertices: line,
      ...layout,
      class: driveway ? 'local' : roadClassOf(way.tags['highway']!),
      speedLimitKmh: driveway ? DRIVEWAY_LIMIT_KMH : speedLimitOf(way.tags),
      noTrucks: noTrucks(way.tags),
      noParking: driveway || noParking(way.tags),
      driveway,
    };
    const forwardTurns =
      way.tags['turn:lanes:forward'] ??
      (layout.backward === 0 ? way.tags['turn:lanes'] : undefined);
    const backwardTurns =
      way.tags['turn:lanes:backward'] ??
      (layout.forward === 0 ? way.tags['turn:lanes'] : undefined);
    if (forwardTurns !== undefined) span.forwardTurns = turnLanes(forwardTurns);
    if (backwardTurns !== undefined) span.backwardTurns = turnLanes(backwardTurns);
    if (way.tags['name']) span.name = way.tags['name'].slice(0, 80);
    return span;
  };

  for (const way of streetWays) {
    if (isRing(way)) continue;
    for (const line of clip(way.nodes.map(vertexOf), inside, widthM, heightM)) {
      spans.push(spanOf(way, line, layouts.get(way.id)!, false));
    }
  }

  // Lights where a driveway meets a street stand at a lot's entrance: the
  // driveway joins the junction, so there is something for the lights to do.
  const onStreet = new Set(spans.flatMap((span) => span.vertices.map((v) => v.key)));
  const service = extract.ways.filter((way) => way.tags['highway'] === 'service');
  for (const vertex of [...vertices.values()]) {
    if (vertex.tags['highway'] !== 'traffic_signals' || !onStreet.has(vertex.key)) continue;
    const id = Number(vertex.key.slice(1));
    if (!inside(vertex) || !Number.isInteger(id)) continue;
    for (const [way, line] of drivewaysFrom(id, service, vertexOf, onStreet)) {
      const length = polylineLength(line.map((v) => v.at));
      const osm = `way/${way.id}`;
      if (length < MIN_DRIVEWAY_M) {
        report.add('check', 'Driveway too short', 'The driveway at these lights was left out.', {
          at: vertex.at,
          osm,
        });
        continue;
      }
      report.add('note', 'Lights at a lot entrance', 'The driveway joins the junction.', {
        at: vertex.at,
        osm,
      });
      spans.push(spanOf(way, line, { forward: 1, backward: 1, centre: false }, true));
    }
  }

  return { streets: joinSpans(cutAtJunctions(spans)), widthM, heightM };
}

const isRing = (way: OsmWay): boolean =>
  way.tags['junction'] === 'roundabout' || way.tags['junction'] === 'circular';

/** Whether a way is a street players get; what is left out goes in the report. */
function keepStreet(way: OsmWay, report: Report): boolean {
  const highway = way.tags['highway'] ?? '';
  if (!STREET.test(highway)) return false;
  const osm = `way/${way.id}`;
  const name = way.tags['name'] ?? 'Unnamed road';
  if (highway.startsWith('motorway') || highway.endsWith('_link')) {
    report.add('note', 'Highways and ramps left out', `${name} (${highway}).`, { osm });
    return false;
  }
  if (isClosed(way.tags)) {
    report.add('note', 'Private streets left out', `${name} is closed to the public.`, { osm });
    return false;
  }
  return true;
}

/**
 * Every way's lanes. A way with no lane tags takes the lanes of a neighbour
 * with the same name, the narrowest if several, so one untagged piece doesn't
 * change a street's width; only a street with no tags at all gets its class's
 * default.
 */
function layoutsOf(ways: readonly OsmWay[], report: Report): Map<number, Layout> {
  const layouts = new Map<number, Layout>();
  for (const way of ways) {
    const layout = taggedLayout(way.tags);
    if (layout) layouts.set(way.id, layout);
  }
  const lanes = (l: Layout): number => l.forward + l.backward;
  let waiting = ways.filter((way) => !layouts.has(way.id));
  for (let found = true; found;) {
    found = false;
    const next: [number, Layout][] = [];
    for (const way of waiting) {
      const name = way.tags['name'];
      if (!name) continue;
      const own = defaultLayout(way.tags);
      const near = ways.flatMap((other): Layout[] => {
        const layout = layouts.get(other.id);
        if (!layout || other.tags['name'] !== name || isRing(other)) return [];
        const [a, b] = [way.nodes[0], way.nodes.at(-1)];
        const [c, d] = [other.nodes[0], other.nodes.at(-1)];
        const same = b === c || a === d;
        if (!same && a !== c && b !== d) return [];
        const turned = same
          ? layout
          : { ...layout, forward: layout.backward, backward: layout.forward };
        // A one-way street's neighbour says nothing about a two-way piece, or the reverse.
        const fits =
          turned.forward > 0 === own.forward > 0 && turned.backward > 0 === own.backward > 0;
        return fits ? [turned] : [];
      });
      if (near.length > 0) next.push([way.id, near.sort((p, q) => lanes(p) - lanes(q))[0]!]);
    }
    for (const [id, layout] of next) {
      layouts.set(id, layout);
      const way = ways.find((w) => w.id === id)!;
      report.add(
        'note',
        'Lanes taken from the next piece',
        `${way.tags['name']}: ${lanes(layout)} lanes.`,
        { osm: `way/${id}` },
      );
      found = true;
    }
    waiting = waiting.filter((way) => !layouts.has(way.id));
  }
  for (const way of waiting) {
    const layout = defaultLayout(way.tags);
    layouts.set(way.id, layout);
    report.add(
      'note',
      'Lanes from the class default',
      `${way.tags['name'] ?? 'Unnamed road'}: ${lanes(layout)} lanes.`,
      { osm: `way/${way.id}` },
    );
  }
  return layouts;
}

function collapseRings(
  rings: readonly OsmWay[],
  vertexOf: (id: number) => Vertex,
  vertices: Map<number, Vertex>,
): void {
  let left = [...rings];
  while (left.length > 0) {
    const ids = new Set(left[0]!.nodes);
    const wayId = left[0]!.id;
    // A ring drawn as several ways: take in every way that touches it.
    for (let size = 0; size !== ids.size;) {
      size = ids.size;
      for (const way of left) {
        if (way.nodes.some((id) => ids.has(id))) way.nodes.forEach((id) => ids.add(id));
      }
    }
    left = left.filter((way) => !way.nodes.some((id) => ids.has(id)));
    const points = [...ids].map((id) => vertexOf(id).at);
    const at: Point = [
      points.reduce((sum, p) => sum + p[0], 0) / points.length,
      points.reduce((sum, p) => sum + p[1], 0) / points.length,
    ];
    const ringRadiusM = points.reduce((sum, p) => sum + distance(p, at), 0) / points.length;
    const vertex: Vertex = { key: `ring${wayId}`, at, tags: {}, ringRadiusM };
    for (const id of ids) vertices.set(id, vertex);
  }
}

/** The parts of a line inside the map, ending exactly on its edge where they leave it. */
function clip(
  line: readonly Vertex[],
  inside: (v: Vertex) => boolean,
  widthM: number,
  heightM: number,
): Vertex[][] {
  const runs: Vertex[][] = [];
  let run: Vertex[] = [];
  const edgeBetween = (a: Vertex, b: Vertex): Vertex => {
    let t = 1;
    for (const [axis, size] of [
      [0, widthM],
      [1, heightM],
    ] as const) {
      const d = b.at[axis] - a.at[axis];
      if (b.at[axis] < 0) t = Math.min(t, (0 - a.at[axis]) / d);
      if (b.at[axis] > size) t = Math.min(t, (size - a.at[axis]) / d);
    }
    const at: Point = [a.at[0] + (b.at[0] - a.at[0]) * t, a.at[1] + (b.at[1] - a.at[1]) * t];
    return { key: `e${a.key.slice(1)}-${b.key.slice(1)}`, at, tags: {}, edge: true };
  };
  const close = (): void => {
    if (run.length > 1) runs.push(run);
    run = [];
  };
  line.forEach((vertex, i) => {
    const before = line[i - 1];
    if (before?.key === vertex.key) return;
    if (inside(vertex)) {
      if (before && !inside(before)) run.push(edgeBetween(vertex, before));
      run.push(vertex);
    } else if (before && inside(before)) {
      run.push(edgeBetween(before, vertex));
      close();
    }
  });
  close();
  return runs;
}

/** The driveways that leave a street's node, each up to DRIVEWAY_M long and ending before another street. */
function drivewaysFrom(
  start: number,
  service: readonly OsmWay[],
  vertexOf: (id: number) => Vertex,
  onStreet: ReadonlySet<string>,
): [OsmWay, Vertex[]][] {
  const legs: [OsmWay, Vertex[]][] = [];
  for (const way of service) {
    way.nodes.forEach((id, i) => {
      if (id !== start) return;
      for (const ids of [way.nodes.slice(i + 1), way.nodes.slice(0, i).reverse()]) {
        const line = [vertexOf(start)];
        let length = 0;
        for (const next of ids) {
          const last = line.at(-1)!;
          const vertex = vertexOf(next);
          const step = distance(last.at, vertex.at);
          const crosses = onStreet.has(vertex.key);
          // Stop well short of the next street, so the driveway doesn't touch it.
          const room = Math.min(DRIVEWAY_M - length, crosses ? step / 2 : step);
          const at = pointAt([last.at, vertex.at], room).point;
          line.push({ key: `d${start}-${next}`, at, tags: {} });
          length += room;
          if (crosses || room < step) break;
        }
        if (line.length > 1) legs.push([way, line]);
      }
    });
  }
  return legs;
}

/** How many street pieces leave each vertex. */
function degrees(spans: readonly Span[]): Map<string, number> {
  const degree = new Map<string, number>();
  for (const { vertices } of spans) {
    vertices.forEach((v, i) => {
      const ends = i === 0 || i === vertices.length - 1 ? 1 : 2;
      degree.set(v.key, (degree.get(v.key) ?? 0) + ends);
    });
  }
  return degree;
}

function cutAtJunctions(spans: readonly Span[]): Span[] {
  const degree = degrees(spans);
  return spans.flatMap((span) => {
    const pieces: Span[] = [];
    let from = 0;
    span.vertices.forEach((v, i) => {
      if (i === 0 || (i < span.vertices.length - 1 && degree.get(v.key)! < 3)) return;
      pieces.push({ ...span, vertices: span.vertices.slice(from, i + 1) });
      from = i;
    });
    return pieces;
  });
}

/** Joins pieces that meet where no other street does, end to end. */
function joinSpans(spans: readonly Span[]): Street[] {
  const at = new Map<string, Span[]>();
  for (const span of spans) {
    for (const v of [span.vertices[0]!, span.vertices.at(-1)!]) {
      at.set(v.key, [...(at.get(v.key) ?? []), span]);
    }
  }
  const joint = (v: Vertex): boolean => at.get(v.key)!.length === 2;
  const used = new Set<Span>();
  const walk = (first: Span, original: Span): Street => {
    used.add(original);
    const street = [first];
    for (;;) {
      const end = street.at(-1)!.vertices.at(-1)!;
      if (!joint(end)) return street;
      const next = at.get(end.key)!.find((span) => !used.has(span));
      if (!next) return street;
      used.add(next);
      street.push(next.vertices[0]!.key === end.key ? next : reverseSpan(next));
    }
  };
  const streets: Street[] = [];
  for (const span of spans) {
    if (used.has(span)) continue;
    if (!joint(span.vertices[0]!)) streets.push(walk(span, span));
    else if (!joint(span.vertices.at(-1)!)) streets.push(walk(reverseSpan(span), span));
  }
  // What is left are loops that meet no other street.
  for (const span of spans) if (!used.has(span)) streets.push(walk(span, span));
  return streets;
}
