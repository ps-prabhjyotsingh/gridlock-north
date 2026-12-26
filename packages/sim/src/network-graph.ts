import type {
  EditRejectReason,
  GraphNode,
  Lane,
  LaneArrow,
  LaneGraph,
  Movement,
  NetworkLane,
  NetworkNode,
  NetworkRoad,
  NetworkSignalPlan,
  Point,
  Road,
  RoadNetwork,
  SignalPlan,
} from '@gridlock/contracts';
import {
  EPSILON,
  add,
  circlePoints,
  classifyMovement,
  dedupe,
  defaultArrows,
  direction,
  distance,
  dot,
  junctionShape,
  laneConnections,
  leftNormal,
  normalize,
  offsetPolyline,
  offsetPolylineAlong,
  polylineLength,
  pseudoAngle,
  rightNormal,
  scale,
  sub,
  trimPolyline,
  turnCurve,
  type LaneArrows,
} from '@gridlock/geometry';
import { MAX_SIGNAL_PHASES } from './simulation';

// Builds the lane graph the sim runs on from an editable road network (C1).
// Lane ids come from the network's ids (a road's lanes from the road, a
// junction's connectors from the lanes they join), so they stay the same when
// other parts of the map change; A7 relies on that to keep cars on lanes that
// survive an edit.

/**
 * Room between where two roads' edges meet and the stop line: a crosswalk's
 * width plus the curve of the corner. It gives right turns a radius of about
 * 6.5 m, as cars need, where geometry's 2 m default would give under 4 m.
 */
const JUNCTION_MARGIN_M = 5;
/** Lanes stop at least this far from a junction where two or more roads meet. */
const MIN_SETBACK_M = 2;
/**
 * An edited road's lanes must be at least this long between the junctions at
 * its ends: room for one car (4.5 m) to wait with IDM's 2 m gap at each end,
 * rounded up. Shorter, the two junctions' turns all but overlap and cars on
 * them collide (seen when the Roads tool crossed two arterials 30 m from their
 * junction, leaving 1.1 m lanes). Loaded maps aren't held to it (see
 * `LaneGraphOptions`).
 */
const MIN_ROAD_LENGTH_M = 10;

export interface LaneGraphOptions {
  /**
   * Roads to refuse (`road_too_short`) if they keep under MIN_ROAD_LENGTH_M of
   * lane: those an edit added or changed, or that meet a junction it changed.
   * A loaded map may have shorter pieces, as real street data does where
   * junctions sit close together; how the M2 import handles them is decided then.
   */
  minLengthFor?: ReadonlySet<string>;
}
/** Lanes shift sideways over this distance to make room for a turn bay. */
const TAPER_M = 20;
/** Speed limits through junctions by movement, capped by the roads' own limits. */
const TURN_SPEED_KMH: Record<Movement, number> = {
  left: 25,
  through: Number.POSITIVE_INFINITY,
  right: 20,
  u_turn: 10,
};
const RING_SPEED_KMH = 25;
const RING_TURN_SPEED_KMH = 20;
/** Approach lanes stop this far outside a roundabout ring's outer edge. */
const RING_GAP_M = 3;
/**
 * A road's way onto a roundabout and its way off join the ring at least this
 * far either side of the road's centreline, as if round a splitter island,
 * so a car waiting to enter and one leaving pass with room between them.
 */
const RING_SPLIT_M = 3;
/**
 * Ring left between neighbouring points where roads join or leave it, so a
 * car merging on and one turning off don't meet in the same spot: the ring
 * grows for roads meeting at a narrow angle, and a set radius too small for
 * them is refused.
 */
const RING_MIN_SEGMENT_M = 5;
/** A ring without a set radius fits its widest road, from 12 m up to the contract's 40 m. */
const RING_DEFAULT_RADIUS_M = 12;
const RING_MAX_RADIUS_M = 40;
/** Points closer than this count as one, so no lane or connector could join them. */
const SAME_POINT_M = 0.01;
/** Signals without a plan get equal phases with the M0 spike's timing. */
export const BALANCED_PHASE = { greenS: 20, amberS: 3, allRedS: 2 } as const;
/** Approaches whose directions have a dot product below this face each other and share a phase. */
const OPPOSITE_DOT = -0.7;
const ALL_ARROWS: LaneArrow[] = ['left', 'through', 'right'];
const THROUGH: LaneArrows = ['through'];
const MAX_ID_LENGTH = 64;
/** The four-unit cycle of `pseudoAngle`. */
const TURN = 4;

/** Why a network can't become a lane graph; A7 answers such edits with `editRejected`. */
export class LaneGraphBuildError extends Error {
  constructor(
    readonly reason: Extract<
      EditRejectReason,
      'road_too_short' | 'invalid_control' | 'invalid_network'
    >,
    /** The road, node or lane at fault. */
    readonly id: string,
    message: string,
  ) {
    super(message);
    this.name = 'LaneGraphBuildError';
  }
}

/** One road meeting a node. */
export interface NodeEnd {
  road: NetworkRoad;
  /** True at the road's `fromNodeId`. */
  atStart: boolean;
  /** Unit direction from the node along the road. */
  dir: Point;
  /** The farther of the road's two edges from its centreline, at this end. */
  halfWidth: number;
  /** How far the road's lanes stop short of the node. */
  setback: number;
  /** Lanes running into the node, listed from the left, with their arrows. */
  arriving: Lane[];
  arrows: LaneArrows[];
  /** Full-length lanes running out of the node, listed from the left (turn bays can't be entered here). */
  departing: Lane[];
}

/** A lane through a junction, with what a signal plan needs to find it. */
interface Connector {
  lane: Lane;
  fromRoadId: string;
  /** The arrow it answers to; null where arrows don't apply (U-turns, roundabouts). */
  arrow: LaneArrow | null;
}

/** A 64-bit digest (two mixed 32-bit halves, integer maths only) for shortening ids. */
function digest(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hex = (h: number) => (h >>> 0).toString(16).padStart(8, '0');
  return hex(h2) + hex(h1);
}

/** The id as is when it fits the contracts' 64 characters, otherwise a prefix plus a digest of it. */
export function fitId(id: string): string {
  if (id.length <= MAX_ID_LENGTH) return id;
  return `${id.slice(0, MAX_ID_LENGTH - 17)}~${digest(id)}`;
}

/**
 * A network id as one part of a derived id. The separators that derived ids
 * use (`/`, `>`, `~`, and `%` itself) are percent-escaped, so a road named
 * `a/f0>b` can't produce the id of another road's lane or connector.
 */
const part = (id: string): string =>
  id.replace(/[%/>~]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

const lastDir = (points: readonly Point[]): Point => direction(points.at(-2)!, points.at(-1)!);
const firstDir = (points: readonly Point[]): Point => direction(points[0]!, points[1]!);
const mean = (values: readonly number[]): number =>
  values.reduce((sum, value) => sum + value, 0) / values.length;
const fullLanes = (specs: readonly NetworkLane[]): number =>
  specs.filter((spec) => spec.bayLengthM === undefined).length;

/**
 * How far lane `index` of `count` sits right of the centreline (right of its
 * own travel): beside the centreline on a two-way road, centred on a one-way
 * road. The same layout as geometry's `laneOffsets`.
 */
const sideOffset = (index: number, count: number, twoWay: boolean, widthM: number): number =>
  twoWay ? (index + 0.5) * widthM : (index - (count - 1) / 2) * widthM;

/**
 * Lane `j`'s id suffix. Full lanes are numbered among the full lanes from the
 * left, and a turn bay is named by its side (`L` or `R`), so adding or
 * removing a bay keeps every other lane's id. Edits carry cars over by lane id
 * (`Simulation.replaceGraph`): numbered by position in the list, a new left
 * bay took over the full lane's id, and its cars were squeezed into the bay.
 */
const laneSuffix = (specs: readonly NetworkLane[], j: number): string =>
  specs[j]!.bayLengthM !== undefined
    ? j === 0
      ? 'L'
      : 'R'
    : String(specs.slice(0, j).filter((spec) => spec.bayLengthM === undefined).length);

/**
 * One direction's lanes along `path` (the centreline in travel order, cut back
 * from both junctions). A turn bay exists only for its last `bayLengthM`
 * metres. Wherever a bay begins, the lanes beside it take their places in the
 * lane order there: a lane that has to move sideways shifts over a taper ending
 * where that bay begins, following the road's bends, and keeps its plain
 * position until then.
 */
function directionLanes(
  road: NetworkRoad,
  side: 'f' | 'b',
  specs: readonly NetworkLane[],
  path: Point[],
  twoWay: boolean,
): Lane[] {
  const widthM = road.laneWidthM;
  const length = polylineLength(path);
  const starts = specs.map((spec) =>
    spec.bayLengthM === undefined ? 0 : length - spec.bayLengthM,
  );
  const bayStarts = [...new Set(starts.filter((_, j) => specs[j]!.bayLengthM !== undefined))].sort(
    (a, b) => a - b,
  );
  if (bayStarts.length > 0 && bayStarts[0]! - TAPER_M < 1) {
    throw new LaneGraphBuildError(
      'road_too_short',
      road.id,
      `Road "${road.id}" is too short for its turn bay and the taper before it`,
    );
  }
  /** Lane `j`'s offset where every lane that has begun by `at` is present. */
  const offsetAt = (j: number, at: number): number => {
    const present = specs.flatMap((_, i) => (starts[i]! <= at ? [i] : []));
    return sideOffset(present.indexOf(j), present.length, twoWay, widthM);
  };
  return specs.map((spec, j) => {
    const begin = starts[j]!;
    const lanePath = begin > 0 ? trimPolyline(path, begin, 0)! : path;
    // Offset stops along this lane, measured from where it begins.
    let current = offsetAt(j, begin);
    const stops: [number, number][] = [[0, current]];
    let free = begin;
    for (const at of bayStarts) {
      if (at <= begin) continue;
      const next = offsetAt(j, at);
      if (Math.abs(next - current) < EPSILON) continue;
      stops.push([Math.max(free, at - TAPER_M) - begin, current], [at - begin, next]);
      current = next;
      free = at;
    }
    const points =
      stops.length === 1 ? offsetPolyline(lanePath, current) : offsetPolylineAlong(lanePath, stops);
    return {
      id: fitId(`${part(road.id)}/${side}${laneSuffix(specs, j)}`),
      kind: spec.bayLengthM === undefined ? 'driving' : 'turn',
      roadId: road.id,
      points,
      widthM,
      speedLimitKmh: road.speedLimitKmh,
      successorIds: [],
    };
  });
}

function arrowsOf(specs: readonly NetworkLane[]): LaneArrows[] {
  const defaults = defaultArrows(specs.length);
  return specs.map((spec, j) => spec.arrows ?? defaults[j]!);
}

/** A turn curve between two lane ends, refusing ends that meet at a single point. */
function curve(nodeId: string, from: Point, fromDir: Point, to: Point, toDir: Point): Point[] {
  if (distance(from, to) < SAME_POINT_M) {
    throw new LaneGraphBuildError(
      'invalid_network',
      nodeId,
      `Two lanes meet at a single point at node "${nodeId}"`,
    );
  }
  return turnCurve(from, fromDir, to, toDir);
}

function connect(
  node: NetworkNode,
  id: string,
  movement: Movement,
  points: Point[],
  widthM: number,
  speedLimitKmh: number,
  successor: Lane,
): Lane {
  return {
    id: fitId(id),
    kind: 'connector',
    nodeId: node.id,
    movement,
    points,
    widthM,
    speedLimitKmh,
    successorIds: [successor.id],
  };
}

/**
 * Connectors at an ordinary junction. Each approach's lanes connect to the
 * other roads by their arrows. Where only two roads meet (a bend), every lane
 * carries on as if through, whatever its arrows say. A dead end gets U-turns.
 */
function junctionConnectors(node: NetworkNode, ends: readonly NodeEnd[]): Connector[] {
  const connectors: Connector[] = [];
  const deadEnd = ends.length === 1;
  const bend = ends.length === 2;
  for (const into of ends) {
    for (const onto of ends) {
      if (into.arriving.length === 0 || onto.departing.length === 0) continue;
      if (onto === into && !deadEnd) continue;
      let movement: Movement;
      let arrow: LaneArrow | null;
      let pairs: [number, number][];
      if (onto === into) {
        movement = 'u_turn';
        arrow = null;
        pairs = into.arriving.map((_, i) => [i, Math.min(i, onto.departing.length - 1)]);
      } else {
        movement = classifyMovement(scale(into.dir, -1), onto.dir);
        const byArrow = bend ? 'through' : movement;
        if (byArrow === 'u_turn') continue;
        arrow = byArrow;
        const arrows = bend ? into.arriving.map(() => THROUGH) : into.arrows;
        pairs = laneConnections(arrows, byArrow, onto.departing.length);
      }
      const speed = Math.min(
        TURN_SPEED_KMH[movement],
        into.road.speedLimitKmh,
        onto.road.speedLimitKmh,
      );
      for (const [i, o] of pairs) {
        const inLane = into.arriving[i]!;
        const outLane = onto.departing[o]!;
        const points = curve(
          node.id,
          inLane.points.at(-1)!,
          lastDir(inLane.points),
          outLane.points[0]!,
          firstDir(outLane.points),
        );
        const lane = connect(
          node,
          `${inLane.id}>${outLane.id}`,
          movement,
          points,
          into.road.laneWidthM,
          speed,
          outLane,
        );
        inLane.successorIds.push(lane.id);
        connectors.push({ lane, fromRoadId: into.road.id, arrow });
      }
    }
  }
  return connectors;
}

export function ringRadius(node: NetworkNode, ends: readonly NodeEnd[]): number {
  if (node.roundaboutRadiusM !== undefined) return node.roundaboutRadiusM;
  const widest = Math.max(0, ...ends.map((end) => end.halfWidth));
  let radius = Math.min(RING_MAX_RADIUS_M, Math.max(RING_DEFAULT_RADIUS_M, 2 * widest + 4));
  // Bigger, a metre at a time, until roads meeting at a narrow angle leave room between them.
  while (radius < RING_MAX_RADIUS_M && !roomOnRing(ends, radius)) radius += 1;
  return radius;
}

/**
 * Whether a ring of `radius` leaves at least RING_MIN_SEGMENT_M of ring
 * between each pair of neighbouring points where roads join it, taking each
 * road to join within the wider of its splitter and its half-width of its
 * centreline (its lanes don't exist yet when the ring is sized).
 */
function roomOnRing(ends: readonly NodeEnd[], radius: number): boolean {
  const points = ends.flatMap((end) => {
    const span = Math.max(RING_SPLIT_M, end.halfWidth);
    return [-span, span].map((offset) =>
      scale(normalize(add(scale(end.dir, radius), scale(rightNormal(end.dir), offset))), radius),
    );
  });
  points.sort((a, b) => pseudoAngle(a) - pseudoAngle(b));
  return points.every(
    (point, k) => distance(point, points[(k + 1) % points.length]!) >= RING_MIN_SEGMENT_M,
  );
}

const ringWidth = (ends: readonly NodeEnd[]): number =>
  Math.max(...ends.map((end) => end.road.laneWidthM));

interface Attachment {
  point: Point;
  end: NodeEnd;
  exit: boolean;
  key: number;
}

/**
 * A single-lane roundabout: the ring, anticlockwise on screen, cut into
 * segments between the points where roads join it, plus entry and exit
 * connectors. Each road leaves the ring just before it passes the road and
 * joins it just after, as right-hand traffic drives it.
 */
function roundaboutConnectors(node: NetworkNode, ends: readonly NodeEnd[]): Connector[] {
  if (ends.length === 0) return [];
  const centre = node.position;
  const radius = ringRadius(node, ends);
  const width = ringWidth(ends);
  const onRing = (toward: Point): Point => add(centre, scale(normalize(toward), radius));
  const tangent = (point: Point): Point => leftNormal(normalize(sub(point, centre)));
  const keyOf = (point: Point): number => pseudoAngle(sub(point, centre));

  const attachments: Attachment[] = [];
  ends.forEach((end) => {
    // Each road meets the ring opposite the middle of its lanes at this end.
    const across = rightNormal(end.dir);
    const along = scale(end.dir, radius);
    const sideways = (point: Point): number => dot(sub(point, centre), across);
    // At least RING_SPLIT_M from the centreline, on the lanes' own side.
    const split = (offset: number): number =>
      Math.sign(offset) * Math.max(Math.abs(offset), offset === 0 ? 0 : RING_SPLIT_M);
    if (end.departing.length > 0) {
      const offset = split(mean(end.departing.map((lane) => sideways(lane.points[0]!))));
      const point = onRing(add(along, scale(across, offset)));
      attachments.push({ point, end, exit: true, key: keyOf(point) });
    }
    if (end.arriving.length > 0) {
      const offset = split(mean(end.arriving.map((lane) => sideways(lane.points.at(-1)!))));
      const point = onRing(add(along, scale(across, offset)));
      attachments.push({ point, end, exit: false, key: keyOf(point) });
    }
  });
  // Circulation runs anticlockwise on screen, so pseudo-angles fall along it.
  const order = new Map(ends.map((end, i) => [end, i]));
  attachments.sort(
    (a, b) =>
      b.key - a.key || order.get(a.end)! - order.get(b.end)! || Number(b.exit) - Number(a.exit),
  );
  const count = attachments.length;
  if (count === 0) return [];
  attachments.forEach((attachment, k) => {
    const next = attachments[(k + 1) % count]!;
    if (count > 1 && distance(attachment.point, next.point) < RING_MIN_SEGMENT_M) {
      throw new LaneGraphBuildError(
        'invalid_control',
        node.id,
        `Roads join roundabout "${node.id}" too close together for its size`,
      );
    }
  });

  /** How far `key` lies along the circulation after `from`, in pseudo-angle units. */
  const ahead = (from: number, key: number): number => (((from - key) % TURN) + TURN) % TURN;
  const base = circlePoints(centre, radius).map((point) => ({ point, key: keyOf(point) }));
  const segments: Lane[] = attachments.map((start, k) => {
    const stop = attachments[(k + 1) % count]!;
    const span = count === 1 ? TURN : ahead(start.key, stop.key);
    const between = base
      .map((p) => ({ point: p.point, along: ahead(start.key, p.key) }))
      .filter((p) => p.along > EPSILON && p.along < span - EPSILON)
      .sort((a, b) => a.along - b.along)
      .map((p) => p.point);
    // Named by the two points it joins, so a segment keeps its id only while it
    // still spans the same stretch; an edit that adds or removes a road between
    // them makes new segments, and cars on the old ones are removed.
    const name = (a: Attachment) => `${part(a.end.road.id)}.${a.exit ? 'out' : 'in'}`;
    return {
      id: fitId(`${part(node.id)}/ring:${name(start)}>${name(stop)}`),
      kind: 'connector',
      nodeId: node.id,
      movement: 'through',
      points: dedupe([start.point, ...between, stop.point]),
      widthM: width,
      speedLimitKmh: RING_SPEED_KMH,
      successorIds: [],
    };
  });

  const connectors: Connector[] = segments.map((lane) => ({
    lane,
    fromRoadId: '',
    arrow: null,
  }));
  attachments.forEach((attachment, k) => {
    const { end, point } = attachment;
    const speed = Math.min(RING_TURN_SPEED_KMH, end.road.speedLimitKmh);
    const before = segments[(k - 1 + count) % count]!;
    // The segment ending here continues round the ring first, then may leave.
    before.successorIds.push(segments[k]!.id);
    if (attachment.exit) {
      for (const outLane of end.departing) {
        const points = curve(
          node.id,
          point,
          tangent(point),
          outLane.points[0]!,
          firstDir(outLane.points),
        );
        const lane = connect(
          node,
          `${part(node.id)}/ring>${outLane.id}`,
          'right',
          points,
          width,
          speed,
          outLane,
        );
        before.successorIds.push(lane.id);
        connectors.push({ lane, fromRoadId: '', arrow: null });
      }
    } else {
      for (const inLane of end.arriving) {
        const points = curve(
          node.id,
          inLane.points.at(-1)!,
          lastDir(inLane.points),
          point,
          tangent(point),
        );
        const lane = connect(
          node,
          `${inLane.id}>${part(node.id)}/ring`,
          'right',
          points,
          end.road.laneWidthM,
          speed,
          segments[k]!,
        );
        inLane.successorIds.push(lane.id);
        connectors.push({ lane, fromRoadId: end.road.id, arrow: null });
      }
    }
  });
  return connectors;
}

export const CLASS_RANK = { local: 0, collector: 1, arterial: 2 } as const;

/** Whether the road has lanes running into the node at this end (built or not). */
export const arrives = (end: NodeEnd): boolean =>
  (end.atStart ? end.road.backward : end.road.forward).length > 0;

/**
 * The roads that keep going at a two-way stop: the network's choice, or else
 * the roads of the highest class among those traffic arrives on (a one-way
 * road leading away keeps nobody going). When more than two share the highest
 * class, the pair facing each other most squarely keeps going, so the stop
 * still stops someone.
 */
export function priorityRoads(node: NetworkNode, ends: readonly NodeEnd[]): string[] {
  if (node.priorityRoadIds) return [...node.priorityRoadIds];
  const arriving = ends.filter(arrives);
  const candidates = arriving.length > 0 ? arriving : ends;
  const top = Math.max(...candidates.map((end) => CLASS_RANK[end.road.class]));
  const best = candidates.filter((end) => CLASS_RANK[end.road.class] === top);
  if (best.length <= 2) return best.map((end) => end.road.id);
  let pair: [NodeEnd, NodeEnd] = [best[0]!, best[1]!];
  let facing = Number.POSITIVE_INFINITY;
  best.forEach((a, i) =>
    best.slice(i + 1).forEach((b) => {
      const d = dot(a.dir, b.dir);
      if (d < facing) {
        facing = d;
        pair = [a, b];
      }
    }),
  );
  return pair.map((end) => end.road.id);
}

/** A plan for a signal the player didn't time: roads facing each other share a phase. */
export function balancedPlan(node: NetworkNode, ends: readonly NodeEnd[]): NetworkSignalPlan {
  const approaches = ends
    .map((end, i) => ({ end, i, key: pseudoAngle(end.dir) }))
    .filter(({ end }) => arrives(end))
    .sort((a, b) => a.key - b.key || a.i - b.i)
    .map(({ end }) => end);
  const taken = new Set<NodeEnd>();
  let groups: NodeEnd[][] = [];
  for (const a of approaches) {
    if (taken.has(a)) continue;
    taken.add(a);
    let partner: NodeEnd | undefined;
    let best = OPPOSITE_DOT;
    for (const b of approaches) {
      if (taken.has(b)) continue;
      const facing = dot(a.dir, b.dir);
      if (facing < best) {
        best = facing;
        partner = b;
      }
    }
    if (partner) taken.add(partner);
    groups.push(partner ? [a, partner] : [a]);
  }
  if (groups.length === 1 && groups[0]!.length === 2) groups = groups[0]!.map((end) => [end]);
  if (groups.length < 2) {
    throw new LaneGraphBuildError(
      'invalid_control',
      node.id,
      `Signal "${node.id}" needs traffic arriving from at least two roads`,
    );
  }
  return {
    offsetS: 0,
    phases: groups.map((group) => ({
      green: group.map((end) => ({ fromRoadId: end.road.id, movements: ALL_ARROWS })),
      ...BALANCED_PHASE,
    })),
  };
}

/**
 * The lane graph's plan for a signal. Movements that no phase lists stay red
 * (the sim treats every connector at a signal as controlled), and a movement
 * may be green in more than one phase.
 */
function signalPlanOf(
  node: NetworkNode,
  ends: readonly NodeEnd[],
  connectors: readonly Connector[],
): SignalPlan {
  const plan = node.signalPlan ?? balancedPlan(node, ends);
  const phases = plan.phases
    .map((phase) => ({
      greenLaneIds: connectors
        .filter(
          ({ fromRoadId, arrow }) =>
            arrow !== null &&
            phase.green.some(
              (green) => green.fromRoadId === fromRoadId && green.movements.includes(arrow),
            ),
        )
        .map(({ lane }) => lane.id),
      greenS: phase.greenS,
      amberS: phase.amberS,
      allRedS: phase.allRedS,
    }))
    // A phase whose movements no lane makes would never let anyone go.
    .filter((phase) => phase.greenLaneIds.length > 0);
  if (phases.length < 2) {
    throw new LaneGraphBuildError(
      'invalid_control',
      node.id,
      `Signal "${node.id}" needs two phases that some lane can use`,
    );
  }
  if (phases.length > MAX_SIGNAL_PHASES) {
    throw new LaneGraphBuildError(
      'invalid_control',
      node.id,
      `Signal "${node.id}" has more than ${MAX_SIGNAL_PHASES} phases`,
    );
  }
  return { offsetS: plan.offsetS, phases };
}

/**
 * A road's two ends, before its lanes exist: its centreline, and at each end
 * its direction away from the node and how wide it is there.
 */
function endsOfRoad(
  road: NetworkRoad,
  nodes: ReadonlyMap<string, NetworkNode>,
): { start: NodeEnd; end: NodeEnd; line: Point[] } {
  const from = nodes.get(road.fromNodeId);
  const to = nodes.get(road.toNodeId);
  if (!from || !to) throw new Error(`Road "${road.id}" joins a node that doesn't exist`);
  const line = dedupe([from.position, ...(road.via ?? []), to.position]);
  if (line.length < 2) {
    throw new LaneGraphBuildError('road_too_short', road.id, `Road "${road.id}" has no length`);
  }
  // Lanes present at each end: a direction's bays only near its own stop line.
  const widthM = road.laneWidthM;
  const forwardAtStart = fullLanes(road.forward);
  const backwardAtEnd = fullLanes(road.backward);
  const twoWay = road.backward.length > 0;
  const halfWidth = (forward: number, backward: number): number =>
    twoWay ? Math.max(forward, backward) * widthM : (forward * widthM) / 2;
  const end = (atStart: boolean, dir: Point, half: number): NodeEnd => ({
    road,
    atStart,
    dir,
    halfWidth: half,
    setback: 0,
    arriving: [],
    arrows: [],
    departing: [],
  });
  return {
    start: end(
      true,
      direction(line[0]!, line[1]!),
      halfWidth(forwardAtStart, road.backward.length),
    ),
    end: end(
      false,
      direction(line.at(-1)!, line.at(-2)!),
      halfWidth(road.forward.length, backwardAtEnd),
    ),
    line,
  };
}

/**
 * A node and the ends of the roads that meet there, in the order the lane
 * graph lists them, for the control helpers in `control-presets.ts`. Their
 * lanes aren't built: use `arrives` rather than `arriving`.
 */
export function endsAtNode(
  network: RoadNetwork,
  nodeId: string,
): { node: NetworkNode; ends: NodeEnd[] } {
  const nodes = new Map(network.nodes.map((node) => [node.id, node]));
  const node = nodes.get(nodeId);
  if (!node) throw new Error(`There is no node "${nodeId}"`);
  const ends: NodeEnd[] = [];
  for (const road of network.roads) {
    if (road.fromNodeId !== nodeId && road.toNodeId !== nodeId) continue;
    const { start, end } = endsOfRoad(road, nodes);
    if (road.fromNodeId === nodeId) ends.push(start);
    if (road.toNodeId === nodeId) ends.push(end);
  }
  return { node, ends };
}

/**
 * A lane on default arrows whose every arrow names a movement this junction
 * doesn't have, such as a middle lane's "through" at a T, takes the turn on
 * its side instead: left for a lane in the left half, right for one in the
 * right half (or the other turn, if only that one exists). Without this,
 * "Add a lane" on a two-lane road ending at a T made a middle lane that no
 * car could leave. Lanes with a real movement, and arrows a player set, stay.
 */
function fitDefaultArrows(end: NodeEnd, ends: readonly NodeEnd[]): void {
  const specs = end.atStart ? end.road.backward : end.road.forward;
  const exists = new Set<LaneArrow>();
  for (const onto of ends) {
    if (onto === end || onto.departing.length === 0) continue;
    const movement = classifyMovement(scale(end.dir, -1), onto.dir);
    if (movement !== 'u_turn') exists.add(movement);
  }
  if (exists.size === 0) return;
  end.arrows = end.arrows.map((arrows, j) => {
    if (specs[j]!.arrows || arrows.some((arrow) => exists.has(arrow))) return arrows;
    const side: LaneArrow = 2 * j < specs.length ? 'left' : 'right';
    const other: LaneArrow = side === 'left' ? 'right' : 'left';
    return [exists.has(side) ? side : exists.has(other) ? other : 'through'];
  });
}

/** The lane graph for a road network: lanes, junction connectors, signals and roundabout rings. */
export function buildLaneGraph(network: RoadNetwork, options: LaneGraphOptions = {}): LaneGraph {
  const nodes = new Map(network.nodes.map((node) => [node.id, node]));
  const endsAt = new Map<string, NodeEnd[]>(network.nodes.map((node) => [node.id, []]));
  const roadEnds = new Map<string, { start: NodeEnd; end: NodeEnd; line: Point[] }>();

  for (const road of network.roads) {
    const ends = endsOfRoad(road, nodes);
    endsAt.get(road.fromNodeId)!.push(ends.start);
    endsAt.get(road.toNodeId)!.push(ends.end);
    roadEnds.set(road.id, ends);
  }

  for (const node of network.nodes) {
    const ends = endsAt.get(node.id)!;
    if (node.control === 'roundabout' && ends.length > 0) {
      const setback = ringRadius(node, ends) + ringWidth(ends) / 2 + RING_GAP_M;
      for (const end of ends) end.setback = setback;
    } else if (ends.length >= 2) {
      const { setbacks } = junctionShape(node.position, ends, JUNCTION_MARGIN_M);
      ends.forEach((end, i) => (end.setback = Math.max(setbacks[i]!, MIN_SETBACK_M)));
    }
  }

  const lanes: Lane[] = [];
  const roads: Road[] = [];
  for (const road of network.roads) {
    const { start, end, line } = roadEnds.get(road.id)!;
    const along = trimPolyline(line, start.setback, end.setback);
    const short =
      options.minLengthFor?.has(road.id) && polylineLength(along ?? []) < MIN_ROAD_LENGTH_M;
    if (!along || short) {
      throw new LaneGraphBuildError(
        'road_too_short',
        road.id,
        `Road "${road.id}" is too short for the junctions at its ends`,
      );
    }
    const twoWay = road.backward.length > 0;
    const forward = directionLanes(road, 'f', road.forward, along, twoWay);
    const backward = directionLanes(road, 'b', road.backward, [...along].reverse(), true);
    const fullLength = (specs: readonly NetworkLane[]) => (_: Lane, j: number) =>
      specs[j]!.bayLengthM === undefined;
    end.arriving = forward;
    end.arrows = arrowsOf(road.forward);
    start.departing = forward.filter(fullLength(road.forward));
    start.arriving = backward;
    start.arrows = arrowsOf(road.backward);
    end.departing = backward.filter(fullLength(road.backward));
    lanes.push(...forward, ...backward);
    roads.push({
      id: road.id,
      class: road.class,
      oneWay: !twoWay,
      speedLimitKmh: road.speedLimitKmh,
      fromNodeId: road.fromNodeId,
      toNodeId: road.toNodeId,
      centreline: line,
      laneIds: [...forward, ...backward].map((lane) => lane.id),
    });
  }

  for (const node of network.nodes) {
    const ends = endsAt.get(node.id)!;
    if (node.control !== 'roundabout' && ends.length >= 3) {
      for (const end of ends) fitDefaultArrows(end, ends);
    }
  }

  const graphNodes: GraphNode[] = network.nodes.map((node) => {
    const ends = endsAt.get(node.id)!;
    const connectors =
      node.control === 'roundabout'
        ? roundaboutConnectors(node, ends)
        : junctionConnectors(node, ends);
    lanes.push(...connectors.map(({ lane }) => lane));
    const graphNode: GraphNode = { id: node.id, position: node.position, control: node.control };
    if (node.control === 'signal') graphNode.signalPlan = signalPlanOf(node, ends, connectors);
    if (node.control === 'stop' && ends.length > 0) {
      graphNode.priorityRoadIds = priorityRoads(node, ends);
    }
    return graphNode;
  });

  // Escaped ids can't collide by construction; this guards the digests and any future id scheme.
  const ids = new Set<string>();
  for (const lane of lanes) {
    const at = lane.roadId ?? lane.nodeId ?? lane.id;
    if (ids.has(lane.id)) {
      throw new LaneGraphBuildError('invalid_network', at, `Two lanes share the id "${lane.id}"`);
    }
    if (lane.points.length < 2) {
      throw new LaneGraphBuildError('invalid_network', at, `Lane "${lane.id}" has no length`);
    }
    ids.add(lane.id);
  }

  return {
    version: 1,
    bounds: network.bounds,
    nodes: graphNodes,
    roads,
    lanes,
    zones: network.zones,
  };
}
