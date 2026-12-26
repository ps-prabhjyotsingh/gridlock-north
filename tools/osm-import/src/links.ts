import type { Point } from '@gridlock/contracts';
import { distance } from '@gridlock/geometry';
import type { StopSign } from './areas';
import type { Report } from './report';
import { reverseSpan, spanLength, type Span, type Street, type Vertex } from './streets';

// Streets as links between junctions, with the controls the map data gives
// them: which junctions have lights, and which way into a junction has a stop
// sign. Junctions too close to stand apart are merged here.

/** What waits at one end of a link, for the traffic arriving there. */
export interface LinkEnd {
  stop: boolean;
  crossing: boolean;
}

export interface Link {
  from: string;
  to: string;
  spans: Street;
  atFrom: LinkEnd;
  atTo: LinkEnd;
}

export interface Junction {
  id: string;
  at: Point;
  /** The OpenStreetMap nodes it stands for; more than one once merged. */
  osmNodes: number[];
  signal: boolean;
  allWayStop: boolean;
  edge: boolean;
  ringRadiusM?: number;
}

export interface Links {
  links: Link[];
  junctions: Map<string, Junction>;
}

/** Junctions closer than this, along the street between them, become one. */
const MERGE_M = 10;
/** Lights tagged at a stop line belong to a junction this near. */
const SIGNAL_REACH_M = 40;
/** A stop sign farther than this from the next junction is worth a look. */
const STOP_REACH_M = 40;
/** A crossing this near a junction is at the junction. */
const CROSSING_REACH_M = 25;
/** A shorter loop back to the same junction is dropped. */
const MIN_LOOP_M = 60;
/** One-way halves of a street split round an island or a roundabout's entry. */
const SPLIT_ENTRY_M = 80;

export const linkLength = (link: Link): number =>
  link.spans.reduce((sum, span) => sum + spanLength(span), 0);

export function linksOf(
  streets: readonly Street[],
  stopSigns: readonly StopSign[],
  report: Report,
): Links {
  const junctions = new Map<string, Junction>();
  const junctionAt = (v: Vertex): string => {
    if (!junctions.has(v.key)) {
      const node = /^n(\d+)$/.exec(v.key);
      junctions.set(v.key, {
        id: v.key,
        at: v.at,
        osmNodes: node ? [Number(node[1])] : [],
        signal: false,
        allWayStop: false,
        edge: v.edge ?? false,
        ...(v.ringRadiusM === undefined ? {} : { ringRadiusM: v.ringRadiusM }),
      });
    }
    return v.key;
  };
  const links = streets.map((spans): Link => ({
    from: junctionAt(spans[0]!.vertices[0]!),
    to: junctionAt(spans.at(-1)!.vertices.at(-1)!),
    spans,
    atFrom: { stop: false, crossing: false },
    atTo: { stop: false, crossing: false },
  }));
  const map: Links = { links, junctions };
  placeControls(map, report);
  for (const sign of stopSigns) addStopSign(map, sign, report);
  return map;
}

/** Puts up a sign the data lacks. One that no longer fits the data is an error, so it can't go unseen. */
function addStopSign(map: Links, { node, street }: StopSign, report: Report): void {
  const id = `n${node}`;
  const ends = map.links.flatMap((link) => [
    ...(link.from === id && link.spans[0]!.name === street ? [link.atFrom] : []),
    ...(link.to === id && link.spans.at(-1)!.name === street ? [link.atTo] : []),
  ]);
  if (ends.length === 0) throw new Error(`Stop sign: ${street} doesn’t meet node ${node}`);
  for (const end of ends) end.stop = true;
  report.add('note', 'Stop signs added by hand', `${street}: not in the data.`, {
    at: map.junctions.get(id)!.at,
    osm: `node/${node}`,
  });
}

export const linksAt = (map: Links, id: string): number =>
  map.links.reduce((n, link) => n + Number(link.from === id) + Number(link.to === id), 0);

const osmOf = (v: Vertex): string => `node/${v.key.slice(1)}`;

function placeControls(map: Links, report: Report): void {
  const isJunction = (id: string): boolean => linksAt(map, id) >= 3;
  const seen = new Set<string>();
  // Signs and lights on a junction itself.
  for (const link of map.links) {
    for (const v of [link.spans[0]!.vertices[0]!, link.spans.at(-1)!.vertices.at(-1)!]) {
      if (seen.has(v.key)) continue;
      seen.add(v.key);
      const junction = map.junctions.get(v.key)!;
      const highway = v.tags['highway'];
      if (highway === 'mini_roundabout') junction.ringRadiusM = 8;
      if (highway !== 'traffic_signals' && highway !== 'stop') continue;
      if (!isJunction(v.key)) {
        report.add('check', 'Control with no junction', `A ${highway} at the end of a street.`, {
          at: v.at,
          osm: osmOf(v),
        });
      } else if (highway === 'traffic_signals') {
        junction.signal = true;
      } else {
        junction.allWayStop = true;
        if (v.tags['stop'] !== 'all') {
          report.add('check', 'Stop sign on a junction', 'Taken as an all-way stop.', {
            at: v.at,
            osm: osmOf(v),
          });
        }
      }
    }
  }
  // Those on the way to one.
  for (const link of map.links) {
    const length = linkLength(link);
    let along = 0;
    link.spans.forEach((span, s) => {
      span.vertices.forEach((v, i) => {
        if (i > 0) along += distance(span.vertices[i - 1]!.at, v.at);
        const first = s === 0 && i === 0;
        const last = s === link.spans.length - 1 && i === span.vertices.length - 1;
        // Two pieces share the vertex between them: read it once.
        if (first || last || (i === 0 && s > 0)) return;
        placeOnApproach(map, link, v, span, along, length - along, isJunction, report);
      });
    });
  }
}

function placeOnApproach(
  map: Links,
  link: Link,
  v: Vertex,
  span: Span,
  toFrom: number,
  toTo: number,
  isJunction: (id: string) => boolean,
  report: Report,
): void {
  const { tags } = v;
  const where = { at: v.at, osm: osmOf(v) };
  const crossing = tags['crossing'];
  const highway = tags['highway'];
  if (highway === 'crossing' || crossing !== undefined) {
    const painted =
      crossing === 'traffic_signals' ||
      crossing === 'marked' ||
      crossing === 'uncontrolled' ||
      crossing === 'zebra';
    const [near, end, id] =
      toFrom < toTo ? [toFrom, link.atFrom, link.from] : [toTo, link.atTo, link.to];
    if (painted && near <= CROSSING_REACH_M && isJunction(id)) {
      end.crossing = true;
    } else if (painted) {
      const lights = crossing === 'traffic_signals';
      report.add(
        lights ? 'check' : 'note',
        lights ? 'Walk signals between junctions' : 'Crosswalks between junctions',
        'Left out: the game has no such crossing yet.',
        where,
      );
    }
    if (highway === 'crossing' || crossing === 'traffic_signals') return;
  }
  if (highway !== 'stop' && highway !== 'give_way' && highway !== 'traffic_signals') return;

  // The end the sign's traffic is driving to: by its direction, else the nearer.
  const direction = tags['direction'] ?? tags['traffic_signals:direction'];
  let toEnd = toTo <= toFrom;
  if (direction === 'forward' || direction === 'backward') {
    toEnd = (direction === 'forward') !== span.reversed;
  } else if (span.forward === 0 || span.backward === 0) {
    toEnd = span.forward > 0;
  }
  const id = toEnd ? link.to : link.from;
  const away = toEnd ? toTo : toFrom;
  const junction = map.junctions.get(id)!;
  if (highway === 'traffic_signals') {
    if (isJunction(id) && away <= SIGNAL_REACH_M) junction.signal = true;
    else report.add('check', 'Control with no junction', 'Lights with nothing to control.', where);
    return;
  }
  if (!isJunction(id)) {
    report.add('check', 'Control with no junction', `A ${highway} sign before no junction.`, where);
    return;
  }
  if (away > STOP_REACH_M) {
    report.add(
      'check',
      'Stop sign far from its junction',
      `It is ${Math.round(away)} m away.`,
      where,
    );
  }
  if (highway === 'give_way') {
    report.add('note', 'Yield signs', 'Taken as a stop sign.', where);
  }
  if (tags['stop'] === 'all') junction.allWayStop = true;
  (toEnd ? link.atTo : link.atFrom).stop = true;
}

/** Puts one junction in place of two; streets that met either now meet it. */
export function mergeJunctions(
  junctions: Map<string, Junction>,
  roads: readonly { from: string; to: string }[],
  a: string,
  b: string,
): void {
  const [keep, gone] = [junctions.get(a)!, junctions.get(b)!];
  const [m, n] = [Math.max(1, keep.osmNodes.length), Math.max(1, gone.osmNodes.length)];
  keep.at = [
    (keep.at[0] * m + gone.at[0] * n) / (m + n),
    (keep.at[1] * m + gone.at[1] * n) / (m + n),
  ];
  keep.osmNodes.push(...gone.osmNodes);
  keep.signal ||= gone.signal;
  keep.allWayStop ||= gone.allWayStop;
  const ring = keep.ringRadiusM ?? gone.ringRadiusM;
  if (ring !== undefined) keep.ringRadiusM = ring;
  junctions.delete(b);
  for (const road of roads) {
    if (road.from === b) road.from = a;
    if (road.to === b) road.to = a;
  }
}

/** Merges junctions, joins split entries, and gives loops a node half way. */
export function tidyLinks(map: Links, report: Report): void {
  for (;;) {
    const short = map.links.find(
      (link) =>
        link.from !== link.to &&
        linkLength(link) < MERGE_M &&
        linksAt(map, link.from) >= 3 &&
        linksAt(map, link.to) >= 3,
    );
    if (!short) break;
    map.links = map.links.filter((link) => link !== short);
    report.add(
      'check',
      'Junctions merged',
      `Two junctions ${linkLength(short).toFixed(1)} m apart.`,
      { at: map.junctions.get(short.from)!.at },
    );
    mergeJunctions(map.junctions, map.links, short.from, short.to);
  }
  joinSplitEntries(map);
  map.links = map.links.flatMap((link) => {
    if (link.from !== link.to) return [link];
    const at = map.junctions.get(link.from)!.at;
    if (linkLength(link) < MIN_LOOP_M) {
      report.add('check', 'Small loops left out', 'A loop back to the same junction.', { at });
      return [];
    }
    return splitLoop(map, link);
  });
}

const oneWay = (link: Link): 'forward' | 'backward' | undefined => {
  if (link.spans.every((span) => span.backward === 0)) return 'forward';
  if (link.spans.every((span) => span.forward === 0)) return 'backward';
  return undefined;
};

export function reverseLink(link: Link): Link {
  return {
    from: link.to,
    to: link.from,
    spans: [...link.spans].reverse().map(reverseSpan),
    atFrom: link.atTo,
    atTo: link.atFrom,
  };
}

/** A street split in two one-way halves for a few metres is one two-way street. */
function joinSplitEntries(map: Links): void {
  const gone = new Set<Link>();
  const joined: Link[] = [];
  map.links.forEach((a, i) => {
    if (gone.has(a) || a.from === a.to || linkLength(a) > SPLIT_ENTRY_M || !oneWay(a)) return;
    const b = map.links
      .slice(i + 1)
      .filter((other) => !gone.has(other) && linkLength(other) <= SPLIT_ENTRY_M && oneWay(other))
      .map((other) =>
        other.from === a.to && other.to === a.from ? [other, reverseLink(other)] : [other, other],
      )
      .find(
        ([, other]) => other!.from === a.from && other!.to === a.to && oneWay(other!) !== oneWay(a),
      );
    if (!b) return;
    gone.add(a).add(b[0]!);
    const other = b[1]!;
    const lanes = (link: Link, side: 'forward' | 'backward'): number =>
      Math.max(...link.spans.map((span) => span[side]));
    joined.push({
      ...a,
      spans: a.spans.map((span) => ({
        ...span,
        forward: Math.max(span.forward, lanes(other, 'forward')),
        backward: Math.max(span.backward, lanes(other, 'backward')),
      })),
      atFrom: {
        stop: a.atFrom.stop || other.atFrom.stop,
        crossing: a.atFrom.crossing || other.atFrom.crossing,
      },
      atTo: {
        stop: a.atTo.stop || other.atTo.stop,
        crossing: a.atTo.crossing || other.atTo.crossing,
      },
    });
  });
  map.links = [...map.links.filter((link) => !gone.has(link)), ...joined];
}

function splitLoop(map: Links, link: Link): Link[] {
  const half = linkLength(link) / 2;
  let along = 0;
  let best: { s: number; i: number; off: number } | undefined;
  link.spans.forEach((span, s) => {
    span.vertices.forEach((v, i) => {
      if (i > 0) along += distance(span.vertices[i - 1]!.at, v.at);
      const end = i === span.vertices.length - 1;
      if (i === 0 || (end && s === link.spans.length - 1)) return;
      const off = Math.abs(along - half);
      if (!best || off < best.off) best = { s, i, off };
    });
  });
  if (!best) return [];
  const { s, i } = best;
  const cut = link.spans[s]!;
  const middle = cut.vertices[i]!;
  const node = /^n(\d+)$/.exec(middle.key);
  map.junctions.set(middle.key, {
    id: middle.key,
    at: middle.at,
    osmNodes: node ? [Number(node[1])] : [],
    signal: false,
    allWayStop: false,
    edge: false,
  });
  const rest = cut.vertices.slice(i);
  const free: LinkEnd = { stop: false, crossing: false };
  return [
    {
      ...link,
      to: middle.key,
      atTo: { ...free },
      spans: [...link.spans.slice(0, s), { ...cut, vertices: cut.vertices.slice(0, i + 1) }],
    },
    {
      ...link,
      from: middle.key,
      atFrom: { ...free },
      spans: [...(rest.length > 1 ? [{ ...cut, vertices: rest }] : []), ...link.spans.slice(s + 1)],
    },
  ];
}
