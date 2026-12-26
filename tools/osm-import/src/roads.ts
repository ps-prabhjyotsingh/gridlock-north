import type { LaneArrow, Point, RoadClass } from '@gridlock/contracts';
import { dedupe, distance } from '@gridlock/geometry';
import { reverseLink, type Junction, type LinkEnd, type Links } from './links';
import type { Report } from './report';
import { spanLength, spanPoints, type Span } from './streets';

// Links to roads of one width: a lane that only appears before a junction
// becomes a turn bay, and where a street changes width, name or limit for
// good, it becomes two roads.

export interface RoadEndDraft extends LinkEnd {
  /** The way whose traffic arrives here, for turn restrictions. */
  wayId: number;
  /** Painted arrows from the left, bays included, when the data has them for every lane. */
  turns?: LaneArrow[][];
  leftBayM?: number;
  rightBayM?: number;
  /** The side whose bay runs the whole road, too short for a taper, as a lane of its own. */
  wholeLane?: 'left' | 'right';
}

export interface RoadDraft {
  id: string;
  from: string;
  to: string;
  line: Point[];
  name?: string;
  class: RoadClass;
  speedLimitKmh: number;
  /** Full-length lanes each way; bays are on the ends. */
  forward: number;
  backward: number;
  noTrucks: boolean;
  noParking: boolean;
  driveway: boolean;
  atFrom: RoadEndDraft;
  atTo: RoadEndDraft;
}

/** The longest bay the contract allows; a longer extra lane is a wider road. */
const MAX_BAY_M = 300;
/** A bay out of a two-way centre turn lane. */
const CENTRE_BAY_M = 30;
/** A shorter stretch of another width, name or limit joins its neighbour. */
const MIN_STRETCH_M = 40;
/** How far a simplified road may stray from the mapped one. */
const SIMPLIFY_M = 0.25;
const MAX_BENDS = 64;

const only = (arrows: LaneArrow[] | undefined, arrow: LaneArrow): boolean =>
  arrows?.length === 1 && arrows[0] === arrow;

/** The bays for traffic arriving at the end of `spans`, taken off their lane counts. */
function takeBays(
  spans: Span[],
  end: LinkEnd,
  atJunction: boolean,
  report: Report,
): { spans: Span[]; end: RoadEndDraft } {
  const last = spans.at(-1)!;
  const out: RoadEndDraft = { ...end, wayId: last.wayId };
  const lanes = last.forward;
  if (lanes === 0 || !atJunction) return { spans, end: out };
  const where = { at: last.vertices.at(-1)!.at, osm: `way/${last.wayId}` };

  let turns = last.forwardTurns;
  if (turns && turns.length !== lanes) {
    report.add('check', 'Turn arrows don’t fit the lanes', 'The arrows were left out.', where);
    turns = undefined;
  }
  let start = spans.length - 1;
  while (start > 0 && spans[start - 1]!.forward === lanes) start--;
  const length = spans.slice(start).reduce((sum, span) => sum + spanLength(span), 0);
  const before = spans[start - 1]?.forward ?? lanes;
  const extra = before > 0 && before < lanes && length <= MAX_BAY_M ? lanes - before : 0;

  const leftOnly = lanes > 1 && only(turns?.[0], 'left');
  const rightOnly = lanes > 1 && only(turns?.at(-1), 'right');
  let left: boolean;
  let right: boolean;
  if (extra > 0) {
    left = leftOnly || (!rightOnly && !turns?.at(-1)?.includes('right'));
    right = extra > Number(left) && (rightOnly || extra > 1 || !left);
  } else {
    // No step to go by: lanes that can only turn are bays, if one is left to go on.
    left = leftOnly;
    right = rightOnly && lanes - Number(left) > 1;
    if (left && lanes - Number(right) === 1) left = false;
    const others = turns?.slice(Number(left), right ? -1 : undefined) ?? [];
    if (others.every((arrows) => only(arrows, 'left') || only(arrows, 'right'))) {
      left = right = false;
    }
  }
  const bays = Number(left) + Number(right);
  const lost = Math.max(0, extra - bays);
  if (lost > 0) {
    report.add('check', 'Extra lanes left out', `${lost} more than a road can add.`, where);
    turns = undefined;
  }
  const bayM = Math.min(MAX_BAY_M, length);
  if (left) out.leftBayM = bayM;
  if (right) out.rightBayM = bayM;
  if (last.centre && !left) {
    out.leftBayM = Math.min(CENTRE_BAY_M, length);
    turns = undefined;
  }
  if (turns?.some((arrows) => arrows.length > 0)) out.turns = turns;
  return {
    spans: spans.map((span, i) =>
      i < start ? span : { ...span, forward: span.forward - bays - lost },
    ),
    end: out,
  };
}

interface Stretch {
  spans: Span[];
  lengthM: number;
}

const sameWidth = (a: Span, b: Span): boolean =>
  a.forward === b.forward && a.backward === b.backward;
const sameRoad = (a: Span, b: Span): boolean =>
  sameWidth(a, b) &&
  a.name === b.name &&
  a.class === b.class &&
  a.speedLimitKmh === b.speedLimitKmh;

/** Runs of like spans; a run too short to matter takes after the neighbour most like it. */
function stretchesOf(spans: readonly Span[], report: Report): Stretch[] {
  let runs: Stretch[] = [];
  const add = (span: Span): void => {
    const run = runs.at(-1);
    if (run && sameRoad(run.spans[0]!, span)) {
      run.spans.push(span);
      run.lengthM += spanLength(span);
    } else {
      runs.push({ spans: [span], lengthM: spanLength(span) });
    }
  };
  spans.forEach(add);
  while (runs.length > 1) {
    const short = runs.reduce((a, b) => (b.lengthM < a.lengthM ? b : a));
    if (short.lengthM >= MIN_STRETCH_M) break;
    const i = runs.indexOf(short);
    const own = short.spans[0]!;
    const near = [runs[i - 1], runs[i + 1]].filter((run) => run !== undefined);
    const like = near.filter((run) => sameWidth(run.spans[0]!, own));
    const model = (like.length > 0 ? like : near).reduce((a, b) => (b.lengthM > a.lengthM ? b : a))
      .spans[0]!;
    if (!sameWidth(model, own)) {
      report.add(
        'note',
        'Short width changes left out',
        `${own.name ?? 'Unnamed road'}: ${own.forward + own.backward} lanes for ${Math.round(short.lengthM)} m.`,
        { at: own.vertices[0]!.at, osm: `way/${own.wayId}` },
      );
    }
    const { name, class: roadClass, speedLimitKmh, forward, backward } = model;
    short.spans = short.spans.map((span) => {
      const changed: Span = { ...span, class: roadClass, speedLimitKmh, forward, backward };
      delete changed.name;
      if (name !== undefined) changed.name = name;
      return changed;
    });
    const all = runs.flatMap((run) => run.spans);
    runs = [];
    all.forEach(add);
  }
  return runs;
}

/** The line with every bend that matters more than `tolerance`, ends kept (Douglas–Peucker). */
export function simplify(points: readonly Point[], tolerance: number): Point[] {
  if (points.length < 3) return [...points];
  const [a, b] = [points[0]!, points.at(-1)!];
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const square = dx * dx + dy * dy;
  let far = 0;
  let index = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i]!;
    const t =
      square === 0
        ? 0
        : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / square));
    const off = distance(p, [a[0] + dx * t, a[1] + dy * t]);
    if (off > far) [far, index] = [off, i];
  }
  if (far <= tolerance) return [a, b];
  return [
    ...simplify(points.slice(0, index + 1), tolerance).slice(0, -1),
    ...simplify(points.slice(index), tolerance),
  ];
}

function lineOf(spans: readonly Span[]): Point[] {
  const points = dedupe(spans.flatMap(spanPoints));
  for (let tolerance = SIMPLIFY_M; ; tolerance *= 2) {
    const line = simplify(points, tolerance);
    if (line.length <= MAX_BENDS + 2) return line;
  }
}

export interface Drafts {
  roads: RoadDraft[];
  junctions: Map<string, Junction>;
}

export function draftRoads(map: Links, report: Report): Drafts {
  const degree = new Map<string, number>();
  for (const { from, to } of map.links) {
    for (const id of [from, to]) degree.set(id, (degree.get(id) ?? 0) + 1);
  }
  const atJunction = (id: string): boolean => degree.get(id)! >= 3;
  const roads: RoadDraft[] = [];
  const ids = new Set<string>();
  const idFor = (from: string, to: string): string => {
    const base = `${from}_${to}`;
    let id = base;
    for (let k = 2; ids.has(id); k++) id = `${base}_${k}`;
    ids.add(id);
    return id;
  };

  for (const link of map.links) {
    const ahead = takeBays(link.spans, link.atTo, atJunction(link.to), report);
    const turned = reverseLink({ ...link, spans: ahead.spans });
    const behind = takeBays(turned.spans, link.atFrom, atJunction(link.from), report);
    const { spans } = reverseLink({ ...turned, spans: behind.spans });
    const stretches = stretchesOf(spans, report);
    let from = link.from;
    stretches.forEach((stretch, k) => {
      const first = k === 0;
      const last = k === stretches.length - 1;
      let to = link.to;
      if (!last) {
        const joint = stretch.spans.at(-1)!.vertices.at(-1)!;
        to = joint.key;
        map.junctions.set(to, {
          id: to,
          at: joint.at,
          osmNodes: [Number(joint.key.slice(1))],
          signal: false,
          allWayStop: false,
          edge: false,
        });
      }
      const most = (test: (span: Span) => boolean): boolean =>
        2 * stretch.spans.filter(test).reduce((sum, span) => sum + spanLength(span), 0) >
        stretch.lengthM;
      const model = stretch.spans[0]!;
      const plain = (span: Span): RoadEndDraft => ({
        stop: false,
        crossing: false,
        wayId: span.wayId,
      });
      let road: RoadDraft = {
        id: idFor(from, to),
        from,
        to,
        line: lineOf(stretch.spans),
        class: model.class,
        speedLimitKmh: model.speedLimitKmh,
        forward: model.forward,
        backward: model.backward,
        noTrucks: most((span) => span.noTrucks),
        noParking: most((span) => span.noParking),
        driveway: model.driveway,
        atFrom: first ? behind.end : plain(stretch.spans[0]!),
        atTo: last ? ahead.end : plain(stretch.spans.at(-1)!),
      };
      if (model.name !== undefined) road.name = model.name;
      if (road.forward === 0) {
        // One-way against the way's direction: roads always have forward lanes.
        road = {
          ...road,
          from: road.to,
          to: road.from,
          line: [...road.line].reverse(),
          forward: road.backward,
          backward: 0,
          atFrom: road.atTo,
          atTo: road.atFrom,
        };
      }
      roads.push(road);
      from = to;
    });
  }
  return { roads, junctions: map.junctions };
}
