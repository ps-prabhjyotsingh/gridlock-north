import {
  RoadNetworkSchema,
  type IntersectionControl,
  type LaneArrow,
  type LaneGraph,
  type NetworkLane,
  type NetworkNode,
  type NetworkRoad,
  type Point,
  type RoadEnd,
  type RoadNetwork,
} from '@gridlock/contracts';
import { classifyMovement, direction, dot, polylineLength, scale } from '@gridlock/geometry';
import { LaneGraphBuildError, buildLaneGraph } from '@gridlock/sim';
import type { OsmRelation } from './extract';
import { mergeJunctions, type Junction } from './links';
import type { Report } from './report';
import type { Drafts, RoadDraft, RoadEndDraft } from './roads';

// Drafts to a road network the sim accepts: arrows, controls and turn bays,
// each tried against the sim's own lane-graph builder.

const LANE_WIDTH_M = 3.5;
/** A bay shorter than this holds hardly a car; it is dropped. */
const MIN_BAY_M = 12;
const BAY_STEP_M = 4;
/** Two streets leaving a junction closer than this in angle need a look. */
const SHARP_COSINE = Math.cos((30 * Math.PI) / 180);
/** Lanes shorter than this between junctions can make cars collide (see the sim's MIN_ROAD_LENGTH_M). */
const SHORT_LANE_M = 10;

const ORDER: readonly LaneArrow[] = ['left', 'through', 'right'];
const cm = (value: number): number => Math.round(value * 100) / 100 + 0;
const point = (p: Point): Point => [cm(p[0]), cm(p[1])];

interface RoadSide {
  road: RoadDraft;
  /** Whether this is the road's `from` end. */
  atFrom: boolean;
  end: RoadEndDraft;
  /** Unit direction from the junction along the road. */
  out: Point;
  arriving: number;
  leaving: number;
}

export interface NetworkSize {
  widthM: number;
  heightM: number;
}

export function networkOf(
  drafts: Drafts,
  relations: readonly OsmRelation[],
  size: NetworkSize,
  report: Report,
): RoadNetwork {
  makeRoom(drafts, size, report);
  const bans = bansOf(drafts, relations, report);
  dropUselessBays(drafts, bans, report);
  const controls = new Map<string, IntersectionControl>();
  const priority = new Map<string, string[]>();
  for (const junction of drafts.junctions.values()) {
    controls.set(junction.id, controlOf(drafts, junction, priority, report));
  }
  for (;;) {
    const network = assemble(drafts, size, (id) => controls.get(id)!, priority, bans);
    try {
      const graph = buildLaneGraph(network);
      reviewShape(drafts, graph, report);
      return RoadNetworkSchema.parse(network);
    } catch (error) {
      if (!(error instanceof LaneGraphBuildError)) throw error;
      if (error.reason === 'invalid_control') {
        controls.set(error.id, 'all_way_stop');
        report.add('check', 'Lights the game can’t run', 'Made an all-way stop.', {
          at: drafts.junctions.get(error.id)!.at,
        });
      } else if (error.reason !== 'road_too_short' || !trimBay(drafts, error.id, report)) {
        throw error;
      }
    }
  }
}

/**
 * The network without arrows, bays or controls: only whether the roads fit
 * between their junctions. They are held to the minimum the sim sets for
 * edited roads (10 m of lane): on Streetsville, cars touched on the 6.6 m
 * between Henry St and Ellen St.
 */
function makeRoom(drafts: Drafts, size: NetworkSize, report: Report): void {
  for (;;) {
    settleLines(drafts);
    const bare: Drafts = {
      junctions: drafts.junctions,
      roads: drafts.roads.map((road) => ({
        ...road,
        atFrom: noBays(road.atFrom),
        atTo: noBays(road.atTo),
      })),
    };
    try {
      buildLaneGraph(
        assemble(bare, size, () => 'none', new Map(), new Map()),
        {
          minLengthFor: new Set(drafts.roads.map((road) => road.id)),
        },
      );
      return;
    } catch (error) {
      if (!(error instanceof LaneGraphBuildError) || error.reason !== 'road_too_short') throw error;
      const road = drafts.roads.find((r) => r.id === error.id)!;
      drafts.roads = drafts.roads.filter((r) => r !== road);
      const at = drafts.junctions.get(road.from)!.at;
      const ends = (id: string): number =>
        drafts.roads.filter((r) => r.from === id || r.to === id).length;
      const name = road.name ?? 'Unnamed road';
      const length = Math.round(polylineLength(road.line));
      if (ends(road.from) === 0 || ends(road.to) === 0) {
        report.add('note', 'Stubs left out', `${name}: ${length} m to a dead end.`, { at });
      } else {
        report.add(
          'check',
          'Junctions merged',
          `${name}: ${length} m between two junctions leaves no room for a car.`,
          { at },
        );
        mergeJunctions(drafts.junctions, drafts.roads, road.from, road.to);
        drafts.roads = drafts.roads.filter((r) => r.from !== r.to);
      }
      dropEmptyJunctions(drafts);
    }
  }
}

const noBays = ({ stop, crossing, wayId }: RoadEndDraft): RoadEndDraft => ({
  stop,
  crossing,
  wayId,
});

/** Lines end exactly on their junctions, which merging may have moved. */
function settleLines({ roads, junctions }: Drafts): void {
  for (const road of roads) {
    road.line[0] = junctions.get(road.from)!.at;
    road.line[road.line.length - 1] = junctions.get(road.to)!.at;
  }
}

export function dropEmptyJunctions({ roads, junctions }: Drafts): void {
  const used = new Set(roads.flatMap((road) => [road.from, road.to]));
  for (const id of [...junctions.keys()]) if (!used.has(id)) junctions.delete(id);
}

function sidesAt({ roads }: Drafts, id: string): RoadSide[] {
  return roads.flatMap((road): RoadSide[] => {
    const sides: RoadSide[] = [];
    if (road.from === id) {
      sides.push({
        road,
        atFrom: true,
        end: road.atFrom,
        out: direction(road.line[0]!, road.line[1]!),
        arriving: road.backward,
        leaving: road.forward,
      });
    }
    if (road.to === id) {
      sides.push({
        road,
        atFrom: false,
        end: road.atTo,
        out: direction(road.line.at(-1)!, road.line.at(-2)!),
        arriving: road.forward,
        leaving: road.backward,
      });
    }
    return sides;
  });
}

const movementTo = (from: RoadSide, to: RoadSide) => classifyMovement(scale(from.out, -1), to.out);

/** The turns this junction has for traffic arriving on `side`. */
function turnsFrom(side: RoadSide, sides: readonly RoadSide[]): Set<LaneArrow> {
  const turns = new Set<LaneArrow>();
  for (const onto of sides) {
    if (onto.road === side.road || onto.leaving === 0) continue;
    const movement = movementTo(side, onto);
    if (movement !== 'u_turn') turns.add(movement);
  }
  return turns;
}

/** Turns traffic may not make, by the road end it arrives on. */
type Bans = Map<RoadEndDraft, Set<LaneArrow>>;

function bansOf(drafts: Drafts, relations: readonly OsmRelation[], report: Report): Bans {
  const bans: Bans = new Map();
  const junctionOf = new Map<number, string>();
  for (const { id, osmNodes } of drafts.junctions.values()) {
    for (const node of osmNodes) junctionOf.set(node, id);
  }
  for (const relation of relations) {
    if (relation.tags['type'] !== 'restriction') continue;
    const rule = relation.tags['restriction'];
    const osm = `relation/${relation.id}`;
    const member = (role: string) => relation.members.filter((m) => m.role === role);
    const [from, via, to] = [member('from'), member('via'), member('to')];
    if (rule?.endsWith('u_turn')) continue;
    const id =
      via.length === 1 && via[0]!.type === 'node' ? junctionOf.get(via[0]!.ref) : undefined;
    // Not on this map, or on a street that was left out.
    if (id === undefined && via[0]?.type === 'node') continue;
    const sides = id === undefined ? [] : sidesAt(drafts, id);
    if (rule !== undefined && sides.length === 2) continue;
    const arriving = sides.filter((s) => s.arriving > 0 && s.end.wayId === from[0]?.ref);
    const leaving = sides.filter((s) => s.leaving > 0 && s.end.wayId === to[0]?.ref);
    if (rule === undefined || arriving.length !== 1 || leaving.length !== 1) {
      report.add('check', 'Turn rules left out', rule ?? 'A rule that depends on time.', {
        osm,
        ...(id === undefined ? {} : { at: drafts.junctions.get(id)!.at }),
      });
      continue;
    }
    const [side, onto] = [arriving[0]!, leaving[0]!];
    const movement = movementTo(side, onto);
    if (movement === 'u_turn') continue;
    const turns = turnsFrom(side, sides);
    const banned = bans.get(side.end) ?? new Set<LaneArrow>();
    if (rule.startsWith('only_')) {
      for (const turn of turns) if (turn !== movement) banned.add(turn);
    } else if (rule.startsWith('no_')) {
      banned.add(movement);
    }
    if ([...turns].every((turn) => banned.has(turn))) {
      report.add('check', 'Turn rules left out', `${rule} would leave no way on.`, { osm });
      continue;
    }
    bans.set(side.end, banned);
    report.add('note', 'Turn rules', `${rule} on ${side.road.name ?? 'an unnamed road'}.`, {
      osm,
      at: drafts.junctions.get(id!)!.at,
    });
  }
  return bans;
}

/** A bay for a turn the junction doesn't have, such as into a driveway that isn't on the map. */
function dropUselessBays(drafts: Drafts, bans: Bans, report: Report): void {
  for (const { id, at } of drafts.junctions.values()) {
    const sides = sidesAt(drafts, id);
    for (const side of sides) {
      const { end } = side;
      const turns = turnsFrom(side, sides);
      for (const [bay, turn] of [
        ['leftBayM', 'left'],
        ['rightBayM', 'right'],
      ] as const) {
        const useful = turns.has(turn) && !bans.get(end)?.has(turn);
        if (end[bay] === undefined || (useful && sides.length > 2)) continue;
        delete end[bay];
        delete end.turns;
        report.add(
          'note',
          'Turn lanes with no turn',
          `${side.road.name ?? 'Unnamed road'}: no ${turn} turn here on this map.`,
          { at },
        );
      }
    }
  }
}

function controlOf(
  drafts: Drafts,
  junction: Junction,
  priority: Map<string, string[]>,
  report: Report,
): IntersectionControl {
  const sides = sidesAt(drafts, junction.id);
  if (sides.length < 3) return 'none';
  const { at } = junction;
  if (junction.ringRadiusM !== undefined) return 'roundabout';
  if (junction.signal) return 'signal';
  const arriving = sides.filter((side) => side.arriving > 0);
  const going = arriving.filter((side) => !side.end.stop);
  if (junction.allWayStop || going.length === 0) return 'all_way_stop';
  const names = [...new Set(sides.map((side) => side.road.name ?? 'unnamed'))].join(' & ');
  if (going.length === arriving.length) {
    // Never made up (10-real-maps.md, Controls): the map data is the truth.
    report.add('check', 'No sign or lights in the data', names, { at });
    return 'none';
  }
  if (going.length > 2) {
    // The rest of the street that has a sign most likely has one too: the two
    // roads that face each other most squarely keep going.
    let best = Number.POSITIVE_INFINITY;
    let pair: RoadSide[] = [];
    going.forEach((a, i) => {
      for (const b of going.slice(i + 1)) {
        const facing = dot(a.out, b.out);
        if (facing < best) [best, pair] = [facing, [a, b]];
      }
    });
    report.add('check', 'Only some stop signs in the data', `${names}: the rest was guessed.`, {
      at,
    });
    priority.set(
      junction.id,
      pair.map((side) => side.road.id),
    );
  } else {
    priority.set(
      junction.id,
      going.map((side) => side.road.id),
    );
  }
  return 'stop';
}

/**
 * The lanes arriving at a road's end. Painted arrows win where they fit the
 * junction; every lane keeps a way on, and every allowed turn keeps a lane.
 */
function lanesFor(
  full: number,
  end: RoadEndDraft,
  turns: ReadonlySet<LaneArrow>,
  bans: ReadonlySet<LaneArrow> | undefined,
  junction: boolean,
): NetworkLane[] {
  if (full === 0) return [];
  const lanes: NetworkLane[] = Array.from({ length: full }, () => ({}));
  if (end.leftBayM !== undefined) lanes.unshift({ bayLengthM: cm(end.leftBayM) });
  if (end.rightBayM !== undefined) lanes.push({ bayLengthM: cm(end.rightBayM) });
  if (!junction) return lanes;
  const painted = end.turns?.length === lanes.length ? end.turns : undefined;
  if (!painted && !bans && !end.wholeLane && lanes.length === full) return lanes;

  const allowed = ORDER.filter((turn) => turns.has(turn) && !bans?.has(turn));
  if (allowed.length === 0) return lanes;
  const [firstLane, lastLane] = [0, lanes.length - 1];
  const has = (arrow: LaneArrow): boolean => painted?.some((l) => l.includes(arrow)) ?? false;
  const arrows = lanes.map((lane, i): Set<LaneArrow> => {
    if (painted && painted[i]!.length > 0) return new Set(painted[i]);
    if (lane.bayLengthM !== undefined && full > 0) {
      return new Set([i === firstLane ? 'left' : 'right']);
    }
    if (end.wholeLane === (i === firstLane ? 'left' : i === lastLane ? 'right' : 'none')) {
      return new Set([end.wholeLane as LaneArrow]);
    }
    const set = new Set<LaneArrow>(['through']);
    if (i === firstLane && !has('left')) set.add('left');
    if (i === lastLane && !has('right')) set.add('right');
    return set;
  });
  arrows.forEach((set, i) => {
    for (const arrow of set) if (!allowed.includes(arrow)) set.delete(arrow);
    if (set.size > 0) return;
    const wish: LaneArrow[] =
      2 * i < lanes.length ? ['left', 'through', 'right'] : ['right', 'through', 'left'];
    set.add(wish.find((arrow) => allowed.includes(arrow))!);
  });
  for (const turn of allowed) {
    if (arrows.some((set) => set.has(turn))) continue;
    const middle = lanes.findIndex((lane) => lane.bayLengthM === undefined);
    arrows[turn === 'left' ? firstLane : turn === 'right' ? lastLane : middle]!.add(turn);
  }
  return lanes.map((lane, i) => ({ arrows: ORDER.filter((a) => arrows[i]!.has(a)), ...lane }));
}

function assemble(
  drafts: Drafts,
  size: NetworkSize,
  controlFor: (id: string) => IntersectionControl,
  priority: ReadonlyMap<string, string[]>,
  bans: Bans,
): RoadNetwork {
  const nodes = [...drafts.junctions.values()].map((junction): NetworkNode => {
    const control = controlFor(junction.id);
    const node: NetworkNode = { id: junction.id, position: point(junction.at), control };
    const roads = priority.get(junction.id);
    if (control === 'stop' && roads) node.priorityRoadIds = roads;
    return node;
  });
  const sides = new Map([...drafts.junctions.keys()].map((id) => [id, sidesAt(drafts, id)]));
  const roads = drafts.roads.map((draft): NetworkRoad => {
    const lanesAt = (id: string, end: RoadEndDraft, full: number): NetworkLane[] => {
      const all = sides.get(id)!;
      const side = all.find((s) => s.end === end)!;
      return lanesFor(full, end, turnsFrom(side, all), bans.get(end), all.length > 2);
    };
    const road: NetworkRoad = {
      id: draft.id,
      class: draft.class,
      speedLimitKmh: draft.speedLimitKmh,
      fromNodeId: draft.from,
      toNodeId: draft.to,
      laneWidthM: LANE_WIDTH_M,
      forward: lanesAt(draft.to, draft.atTo, draft.forward),
      backward: lanesAt(draft.from, draft.atFrom, draft.backward),
    };
    if (draft.line.length > 2) road.via = draft.line.slice(1, -1).map(point);
    if (draft.name !== undefined) road.name = draft.name;
    if (draft.noTrucks) road.truckBan = true;
    if (draft.noParking) road.noParking = true;
    const ruleAt = (id: string, end: RoadEndDraft, arriving: number): RoadEnd | undefined => {
      const rule: RoadEnd = {};
      // Lights have crosswalks on every leg without being told.
      if (end.crossing && controlFor(id) !== 'signal') rule.crossing = 'crosswalk';
      if (arriving > 0 && bans.get(end)?.has('left')) rule.noLeftTurn = true;
      return Object.keys(rule).length > 0 ? rule : undefined;
    };
    const fromEnd = ruleAt(draft.from, draft.atFrom, draft.backward);
    const toEnd = ruleAt(draft.to, draft.atTo, draft.forward);
    if (fromEnd) road.fromEnd = fromEnd;
    if (toEnd) road.toEnd = toEnd;
    return road;
  });
  return {
    version: 1,
    bounds: { minX: 0, minY: 0, maxX: cm(size.widthM), maxY: cm(size.heightM) },
    nodes,
    roads,
    zones: [],
  };
}

/**
 * Makes room on a road too short for its lanes: shortens its longest bay, then
 * runs that bay the whole length of the road, then leaves it out. A road with
 * no extra lanes gets its room from the roads it meets. False if nothing can
 * give way.
 */
function trimBay(drafts: Drafts, roadId: string, report: Report): boolean {
  const road = drafts.roads.find((r) => r.id === roadId)!;
  const near = drafts.roads.filter(
    (r) => r !== road && [r.from, r.to].some((id) => id === road.from || id === road.to),
  );
  const drop = (r: RoadDraft, end: RoadEndDraft): void => {
    delete end.turns;
    report.add('check', 'Turn lanes with no room', `${r.name ?? 'Unnamed road'}: left out.`, {
      at: drafts.junctions.get(end === r.atTo ? r.to : r.from)!.at,
    });
  };
  const narrow = (roads: readonly RoadDraft[]): boolean => {
    for (const r of roads) {
      for (const end of [r.atFrom, r.atTo]) {
        if (!end.wholeLane) continue;
        delete end.wholeLane;
        if (end === r.atTo) r.forward--;
        else r.backward--;
        drop(r, end);
        return true;
      }
    }
    return false;
  };
  const own = longestBay([road]);
  if (own) {
    const next = Math.min(own.end[own.bay]! - BAY_STEP_M, polylineLength(road.line));
    if (next >= MIN_BAY_M) {
      own.end[own.bay] = next;
      return true;
    }
    delete own.end[own.bay];
    if (own.end.wholeLane) {
      drop(road, own.end);
      return true;
    }
    own.end.wholeLane = own.bay === 'leftBayM' ? 'left' : 'right';
    if (own.end === road.atTo) road.forward++;
    else road.backward++;
    return true;
  }
  if (narrow([road])) return true;
  const other = longestBay(near);
  if (!other) return narrow(near);
  // A neighbour's bay takes room by being there, however long it is.
  delete other.end[other.bay];
  drop(other.road, other.end);
  return true;
}

function longestBay(roads: readonly RoadDraft[]) {
  let longest: { road: RoadDraft; end: RoadEndDraft; bay: 'leftBayM' | 'rightBayM' } | undefined;
  for (const road of roads) {
    for (const end of [road.atFrom, road.atTo]) {
      for (const bay of ['leftBayM', 'rightBayM'] as const) {
        const m = end[bay];
        if (m !== undefined && m > (longest ? longest.end[longest.bay]! : 0)) {
          longest = { road, end, bay };
        }
      }
    }
  }
  return longest;
}

/** Shapes that build but may not drive well. */
function reviewShape(drafts: Drafts, graph: LaneGraph, report: Report): void {
  for (const { id, at } of drafts.junctions.values()) {
    const sides = sidesAt(drafts, id);
    const sharp = sides.some((a, i) =>
      sides.slice(i + 1).some((b) => dot(a.out, b.out) > SHARP_COSINE),
    );
    if (sharp) report.add('check', 'Streets at a sharp angle', 'Under 30° apart.', { at });
  }
  const lanes = new Map(graph.lanes.map((lane) => [lane.id, lane]));
  for (const road of graph.roads) {
    const shortest = Math.min(
      ...road.laneIds
        .map((id) => lanes.get(id)!)
        .filter((lane) => lane.kind === 'driving')
        .map((lane) => polylineLength(lane.points)),
    );
    if (shortest < SHORT_LANE_M) {
      const name = drafts.roads.find((r) => r.id === road.id)?.name ?? 'Unnamed road';
      report.add('check', 'Very short streets', `${name}: ${shortest.toFixed(1)} m of lane.`, {
        at: road.centreline[0]!,
      });
    }
  }
}
