import type {
  ParkingLot,
  Point,
  RealArea,
  RealAreaKind,
  RealBuildingKind,
  RealLineKind,
  RealScenery,
  RoadNetwork,
  Zone,
} from '@gridlock/contracts';
import { pointAt, polylineLength } from '@gridlock/geometry';
import type { Area } from './areas';
import type { OsmExtract, Tags } from './extract';
import { projectionOf } from './project';
import type { Report } from './report';
import { simplify } from './roads';
import {
  areaOf,
  centreOf,
  clipLine,
  clipRing,
  hullOf,
  isInside,
  middleOf,
  nearestOn,
  ringsOf,
  type Box,
  type Ring,
} from './shapes';

// What stands and lies between the streets: buildings, sorted into kinds by
// the rules in docs/design/handoff/10-real-maps.md, the homes and jobs in
// them, parking lots, and the ground.

/** Scenery is drawn this far past the map's edge, so none of it ends in view. */
const MARGIN_M = 40;
/** A building farther than this from every street sends no trips. */
const REACH_M = 120;
/** Buildings along this much of a road share a zone. */
const ZONE_STRETCH_M = 60;

// Homes and jobs, estimated: OpenStreetMap has footprints, not people.
// Household and floor-space figures are round ones for an Ontario suburb.
const PEOPLE_PER_HOUSE = 3;
const PEOPLE_PER_FLAT = 2;
/** Footprint of one home in a row or pair. */
const ROW_HOME_M2 = 75;
/** Floor space of a flat, its share of halls and stairs included. */
const FLAT_M2 = 110;
const FLAT_LEVELS = 3;
/** Floor space per job. */
const JOB_M2: Readonly<Record<string, number>> = {
  office: 25,
  civic: 40,
  industrial: 90,
  sports_centre: 150,
  train_station: 100,
  school: 90,
};
const SHOP_JOB_M2 = 45;
const CHURCH_JOBS = 3;

const HOUSE_MAX_M2 = 350;
const TERRACE_MAX_M2 = 900;
const UNTAGGED_HOUSE_MAX_M2 = 260;
const UNTAGGED_NEAR_ARTERIAL_M = 30;
const CHURCH_MIN_M2 = 300;

const [STALL_WIDE_M, STALL_DEEP_M, AISLE_M] = [2.75, 5.2, 6.6];
/** Room for one car, its share of the aisle included, in a lot with no aisles mapped. */
const LOT_M2_PER_CAR = 28;
const MIN_LOT_CARS = 3;
const MAX_LOT_CORNERS = 64;

const NAME_LENGTH = 80;

interface Shape {
  /** The OpenStreetMap object, such as `way/12`. */
  osm: string;
  tags: Tags;
  ring: Ring;
  holes: Ring[];
}

interface Building extends Shape {
  kind: RealBuildingKind;
  middle: Point;
  m2: number;
}

export interface Places {
  zones: Zone[];
  parkingLots: ParkingLot[];
  scenery: RealScenery;
}

/** A street's middle line, and whether it is on the map or was left out. */
interface StreetLine {
  id: string;
  line: Point[];
  arterial: boolean;
}

export function placesOf(
  extract: OsmExtract,
  area: Area,
  network: RoadNetwork,
  leftOut: readonly Point[][],
  report: Report,
): Places {
  const { toGame, widthM, heightM } = projectionOf(area);
  const nodes = new Map(extract.nodes.map(({ id, lon, lat }) => [id, toGame(lon, lat)]));
  const ways = new Map(extract.ways.map((way) => [way.id, way]));
  const line = (ids: readonly number[]): Point[] =>
    ids.flatMap((id) => {
      const at = nodes.get(id);
      return at ? [at] : [];
    });
  const box: Box = {
    minX: -MARGIN_M,
    minY: -MARGIN_M,
    maxX: widthM + MARGIN_M,
    maxY: heightM + MARGIN_M,
  };
  const onMap = ([x, y]: Point): boolean => x >= 0 && x <= widthM && y >= 0 && y <= heightM;

  const shapes = shapesOf(extract, line, report);
  const positions = new Map(network.nodes.map((node) => [node.id, node.position]));
  const streets = network.roads.map((road): StreetLine => ({
    id: road.id,
    line: [positions.get(road.fromNodeId)!, ...(road.via ?? []), positions.get(road.toNodeId)!],
    arterial: road.class === 'arterial',
  }));
  /** Beside a street that was left out: drawing it would leave houses on no street. */
  const stranded = (p: Point): boolean => {
    const off = Math.min(...leftOut.map((street) => nearestOn(p, street).off));
    return off < REACH_M && off < Math.min(...streets.map((s) => nearestOn(p, s.line).off));
  };

  const landUse = shapes.filter((s) => s.tags['landuse'] !== undefined);
  const schools = shapes.filter((s) => s.tags['amenity'] === 'school' && !s.tags['building']);
  const arterials = streets.filter((s) => s.arterial);
  const buildings = shapes
    .filter((s) => s.tags['building'] !== undefined && s.tags['building'] !== 'no')
    .map((shape): Building => {
      const middle = middleOf(shape.ring);
      const m2 = areaOf(shape.ring);
      const inSchool = schools.some((school) => isInside(middle, school.ring));
      const ground = landUse.find((s) => isInside(middle, s.ring))?.tags['landuse'];
      const nearArterial = arterials.some(
        (s) => nearestOn(middle, s.line).off <= UNTAGGED_NEAR_ARTERIAL_M,
      );
      const kind = kindOf(shape.tags, m2, ground, inSchool, nearArterial);
      return { ...shape, kind, middle, m2 };
    })
    .filter(({ middle }) => onMap(middle));
  const standing = buildings.filter(({ middle }) => !stranded(middle));
  if (standing.length < buildings.length) {
    report.add(
      'note',
      'Buildings left out',
      `${buildings.length - standing.length} beside streets that aren’t on the map.`,
    );
  }

  const scenery: RealScenery = {
    buildings: standing.map(({ kind, ring }) => ({ kind, outline: outlineOf(ring) })),
    areas: [],
    lines: [],
  };
  for (const shape of shapes) {
    const kind = areaKindOf(shape.tags);
    if (!kind || (kind === 'parking' && stranded(middleOf(shape.ring)))) continue;
    const ring = clipRing(shape.ring, box);
    if (ring.length === 0) continue;
    const drawn: RealArea = { kind, outline: outlineOf(ring) };
    const holes = shape.holes.map((hole) => clipRing(hole, box)).filter((h) => h.length > 0);
    if (holes.length > 0) drawn.holes = holes.map((hole) => outlineOf(hole));
    scenery.areas.push(drawn);
  }
  const aisles: Point[][] = [];
  for (const { nodes: ids, tags } of ways.values()) {
    const kind = lineKindOf(tags);
    if (!kind) continue;
    const points = line(ids);
    if (points.length < 2) continue;
    if (kind === 'parking_aisle') aisles.push(points);
    const local = kind === 'driveway' || kind === 'parking_aisle' || kind === 'footway';
    if (local && stranded(pointAt(points, polylineLength(points) / 2).point)) continue;
    for (const run of clipLine(points, box)) {
      if (polylineLength(run) > 1) {
        scenery.lines.push({ kind, points: simplify(run, 0.2).map(dm) });
      }
    }
  }

  return {
    zones: zonesOf(
      standing,
      schools.filter((s) => onMap(middleOf(s.ring))),
      streets,
      report,
    ),
    parkingLots: lotsOf(
      shapes.filter((s) => onMap(middleOf(s.ring)) && !stranded(middleOf(s.ring))),
      aisles,
    ),
    scenery,
  };
}

/** To the decimetre: finer than anyone can see. */
const dm = (p: Point): Point => [Math.round(p[0] * 10) / 10 + 0, Math.round(p[1] * 10) / 10 + 0];

/** A ring as the map file keeps it, without corners too slight to see. */
function outlineOf(ring: Ring, maxCorners = 1024): Ring {
  const half = Math.floor(ring.length / 2);
  const [a, b] = [ring.slice(0, half + 1), [...ring.slice(half), ring[0]!]];
  for (let tolerance = 0.15; ; tolerance *= 2) {
    const slim = [...simplify(a, tolerance).slice(0, -1), ...simplify(b, tolerance).slice(0, -1)];
    if (slim.length < 3) return ring.map(dm);
    if (slim.length <= maxCorners) return slim.map(dm);
  }
}

/** Closed ways and multipolygons, as outlines with their holes. */
function shapesOf(
  extract: OsmExtract,
  line: (ids: readonly number[]) => Point[],
  report: Report,
): Shape[] {
  const shapes: Shape[] = [];
  const add = (osm: string, tags: Tags, ids: readonly number[], holes: Ring[]): void => {
    const ring = line(ids);
    if (ring.length >= 3) shapes.push({ osm, tags, ring, holes });
  };
  for (const { id, nodes, tags } of extract.ways) {
    if (tags['highway'] || nodes.length < 4 || nodes[0] !== nodes.at(-1)) continue;
    add(`way/${id}`, tags, nodes.slice(0, -1), []);
  }
  const ways = new Map(extract.ways.map((way) => [way.id, way.nodes]));
  for (const { id, members, tags } of extract.relations) {
    if (tags['type'] !== 'multipolygon') continue;
    const rings = (role: string): number[][] =>
      ringsOf(
        members.flatMap((m) => {
          const nodes = m.type === 'way' && m.role === role ? ways.get(m.ref) : undefined;
          return nodes ? [nodes] : [];
        }),
      );
    const outer = rings('outer');
    const holes = rings('inner').map(line);
    if (outer.length === 0) {
      report.add('check', 'Outlines that don’t close', 'Left out.', { osm: `relation/${id}` });
    }
    for (const ring of outer) {
      const outline = line(ring);
      add(
        `relation/${id}`,
        tags,
        ring,
        holes.filter((hole) => isInside(hole[0]!, outline)),
      );
    }
  }
  return shapes;
}

function kindOf(
  tags: Tags,
  m2: number,
  ground: string | undefined,
  inSchool: boolean,
  nearArterial: boolean,
): RealBuildingKind {
  const tag = tags['building']!;
  if (/^(garage|garages|shed|roof|service|carport)$/.test(tag)) return 'shed';
  if (/^(house|detached|semidetached_house|bungalow)$/.test(tag)) return 'house';
  if (tag === 'terrace') return m2 < TERRACE_MAX_M2 ? 'house' : 'apartments';
  if (tag === 'residential') return m2 < HOUSE_MAX_M2 ? 'house' : 'apartments';
  if (tag === 'apartments') return 'apartments';
  if (tag === 'industrial' || tag === 'sports_centre') return 'industrial';
  if (tag === 'school' || tag === 'church') return tag;
  if (tag !== 'yes') return 'shop';
  if (inSchool) return 'school';
  switch (ground) {
    case 'residential':
      return m2 < HOUSE_MAX_M2 ? 'house' : 'apartments';
    case 'retail':
    case 'commercial':
    case 'railway':
      return 'shop';
    case 'industrial':
      return 'industrial';
    case 'religious':
      return m2 > CHURCH_MIN_M2 ? 'church' : 'house';
    default:
      return m2 < UNTAGGED_HOUSE_MAX_M2 && !nearArterial ? 'house' : 'shop';
  }
}

function areaKindOf(tags: Tags): RealAreaKind | undefined {
  if (tags['building']) return undefined;
  if (tags['natural'] === 'water') return 'water';
  if (tags['natural'] === 'wood' || tags['landuse'] === 'forest') return 'woods';
  if (tags['natural'] === 'scrub') return 'scrub';
  const leisure = tags['leisure'];
  if (leisure === 'park' || leisure === 'pitch' || leisure === 'playground') return leisure;
  if (tags['landuse'] === 'recreation_ground') return 'park';
  if (tags['landuse'] === 'cemetery') return 'cemetery';
  const covered = /^(underground|multi-storey|rooftop)$/.test(tags['parking'] ?? '');
  return tags['amenity'] === 'parking' && !covered ? 'parking' : undefined;
}

function lineKindOf(tags: Tags): RealLineKind | undefined {
  if (tags['tunnel'] && tags['tunnel'] !== 'no') return undefined;
  const highway = tags['highway'];
  if (highway === 'service') {
    return tags['service'] === 'parking_aisle' ? 'parking_aisle' : 'driveway';
  }
  if (highway && /^(footway|path|cycleway|pedestrian|steps|track)$/.test(highway)) {
    // Streets draw their own sidewalks and crossings.
    return /^(sidewalk|crossing)$/.test(tags['footway'] ?? '') ? undefined : 'footway';
  }
  if (highway) return undefined;
  if (tags['railway'] === 'rail') return 'rail';
  const waterway = tags['waterway'];
  return waterway === 'river' || waterway === 'stream' ? waterway : undefined;
}

/** People who live in a building, and jobs in it. */
export function peopleIn(
  kind: RealBuildingKind,
  m2: number,
  tags: Tags,
): { population: number; jobs: number } {
  const tag = tags['building'] ?? 'yes';
  const levels = Number(tags['building:levels']) || undefined;
  switch (kind) {
    case 'shed':
      return { population: 0, jobs: 0 };
    case 'house': {
      const shared = tag === 'semidetached_house' || tag === 'terrace';
      const homes = shared ? Math.max(1, Math.round(m2 / ROW_HOME_M2)) : 1;
      return { population: homes * PEOPLE_PER_HOUSE, jobs: 0 };
    }
    case 'apartments': {
      const flats = Math.max(2, Math.round((m2 * (levels ?? FLAT_LEVELS)) / FLAT_M2));
      return { population: flats * PEOPLE_PER_FLAT, jobs: 0 };
    }
    case 'church':
      return { population: 0, jobs: CHURCH_JOBS };
    default: {
      const each = JOB_M2[kind === 'shop' ? tag : kind] ?? SHOP_JOB_M2;
      return { population: 0, jobs: Math.max(1, Math.round((m2 * (levels ?? 1)) / each)) };
    }
  }
}

/** A zone for each school, and one for each use along each stretch of road. */
function zonesOf(
  buildings: readonly Building[],
  schools: readonly Shape[],
  streets: readonly StreetLine[],
  report: Report,
): Zone[] {
  const zones: Zone[] = [];
  const nearest = (p: Point): { id: string; off: number; along: number } =>
    streets
      .map(({ id, line }) => ({ id, ...nearestOn(p, line) }))
      .reduce((a, b) => (b.off < a.off ? b : a));
  const total = (list: readonly Building[]) =>
    list
      .map(({ kind, m2, tags }) => peopleIn(kind, m2, tags))
      .reduce((a, b) => ({ population: a.population + b.population, jobs: a.jobs + b.jobs }), {
        population: 0,
        jobs: 0,
      });

  const taken = new Set<Building>();
  for (const school of schools) {
    const own = buildings.filter(
      (b) => b.kind === 'school' && !taken.has(b) && isInside(b.middle, school.ring),
    );
    if (own.every((b) => nearest(b.middle).off > REACH_M)) continue;
    own.forEach((b) => taken.add(b));
    const zone: Zone = {
      id: `school-${school.osm.replace('/', '')}`,
      landUse: 'school',
      polygon: outlineOf(school.ring),
      ...total(own),
    };
    const name = school.tags['name']?.slice(0, NAME_LENGTH);
    if (name) zone.name = name;
    zones.push(zone);
  }

  const groups = new Map<string, Building[]>();
  let far = 0;
  for (const building of buildings) {
    if (taken.has(building) || building.kind === 'shed') continue;
    const near = nearest(building.middle);
    if (near.off > REACH_M) {
      far++;
      continue;
    }
    const key = [near.id, Math.floor(near.along / ZONE_STRETCH_M), landUseOf(building.kind)];
    const group = groups.get(key.join('|'));
    if (group) group.push(building);
    else groups.set(key.join('|'), [building]);
  }
  if (far > 0) {
    report.add('note', 'Buildings without trips', `${far} are over ${REACH_M} m from a street.`);
  }
  for (const [key, group] of groups) {
    const road = key.split('|')[0];
    const onRoad = (ring: Ring): boolean => nearest(centreOf(ring)).id === road;
    // Its cars join the road nearest its middle: on a bend or a corner the
    // hull's middle can be nearer another, but one building's isn't.
    const hull = hullOf(group.flatMap((b) => b.ring)).map(dm);
    const polygon = onRoad(hull)
      ? hull
      : (group.map((b) => outlineOf(b.ring)).find(onRoad) ?? squareAt(group[0]!.middle));
    zones.push({
      // Named for its first building, so other buildings can come and go.
      id: `z-${group[0]!.osm.replace('/', '')}`,
      landUse: landUseOf(group[0]!.kind),
      polygon,
      ...total(group),
    });
  }
  return zones;
}

function squareAt([x, y]: Point): Ring {
  return [dm([x - 2, y - 2]), dm([x + 2, y - 2]), dm([x + 2, y + 2]), dm([x - 2, y + 2])];
}

function landUseOf(kind: RealBuildingKind): Zone['landUse'] {
  if (kind === 'house' || kind === 'apartments') return 'residential';
  if (kind === 'industrial' || kind === 'school') return kind;
  return 'commercial';
}

function lotsOf(shapes: readonly Shape[], aisles: readonly Point[][]): ParkingLot[] {
  return shapes.flatMap((shape): ParkingLot[] => {
    const { tags, ring, osm } = shape;
    if (tags['amenity'] !== 'parking' || tags['parking'] === 'street_side') return [];
    const covered = /^(underground|multi-storey|rooftop)$/.test(tags['parking'] ?? '');
    const tagged = Number(tags['capacity']);
    const capacity =
      Number.isInteger(tagged) && tagged > 0
        ? tagged
        : stallsAlong(ring, aisles) || Math.floor(areaOf(ring) / LOT_M2_PER_CAR);
    if (capacity < MIN_LOT_CARS) return [];
    return [
      {
        id: `lot-${osm.replace('/', '')}`,
        kind: covered ? 'garage' : 'lot',
        polygon: outlineOf(ring, MAX_LOT_CORNERS),
        capacity: Math.min(5000, capacity),
      },
    ];
  });
}

/** Stalls on both sides of the aisles, where they fall inside the lot. */
function stallsAlong(ring: Ring, aisles: readonly Point[][]): number {
  let stalls = 0;
  for (const aisle of aisles) {
    const length = polylineLength(aisle);
    for (let s = STALL_WIDE_M / 2; s < length; s += STALL_WIDE_M) {
      const { point, dir } = pointAt(aisle, s);
      for (const side of [-1, 1]) {
        const off = side * (AISLE_M / 2 + STALL_DEEP_M / 2);
        if (isInside([point[0] - dir[1] * off, point[1] + dir[0] * off], ring)) stalls++;
      }
    }
  }
  return stalls;
}
