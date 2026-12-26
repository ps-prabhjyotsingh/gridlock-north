import type { LaneGraph, Point, RoadClass } from '@gridlock/contracts';
import { mapColor, mapSize, vehicleColor } from '../theme/design-map-tokens';
import { hull, lineLength } from './roads';

// The toy town between the streets (B28; 06-three-zooms › Building kit,
// 11-block-interiors): houses with gable roofs and back gardens, shops built
// to the sidewalk with awnings and a paved lot behind, big flat roofs for
// works and depots, a school with its field, a hospital with its cross,
// parks, and trees along every street. A generated town's zones say only what
// a block is for, so what stands on them is made up here, the same each time
// from the zone's id. Drawing only: nothing here goes back to the sim, and
// cars never look at it. (Real maps bring their buildings' own outlines.)

type Zone = LaneGraph['zones'][number];
const day = mapColor.day;

/** A building: its roof where it stands, and the wall that shows below and beside it. */
export interface Building {
  roof: Point[];
  roofColor: string;
  /** The wall, as the outline round the roof and the roof moved down and right by its height. */
  wall: Point[];
  wallColor: string;
  /** A gable roof's far slope, in its darker tone; and its ridge. */
  slope?: Point[];
  slopeColor?: string;
  ridge?: [Point, Point];
  /** A flat roof's parapet: a line just inside its edge. */
  parapet?: Point[];
  parapetColor?: string;
  /** Roof units, vents and the like: small pale boxes. */
  units?: Point[][];
  /** A shop's awning over the sidewalk. */
  awning?: Point[];
  awningColor?: string;
  /** A hospital's cross. */
  cross?: Point[][];
  crossColor?: string;
  /** A big flat roof's seams: lines across it. */
  seams?: [Point, Point][];
  seamColor?: string;
}

/** A patch of ground of one colour: a lawn, a park, a driveway, a lot, a playing field. */
export interface Patch {
  outline: Point[];
  color: string;
}

/** A parked car in a lot: a small box in a car's colour. */
export interface ParkedCar {
  outline: Point[];
  color: string;
}

export interface Tree {
  at: Point;
  radius: number;
}

/**
 * What stands between the streets. The ground (`patches`, and the `lines` on
 * it) is drawn under the roads, so a road built through a block cuts through
 * its lawns and lots; what stands on the ground (`cars`, `buildings`,
 * `trees`) is drawn over them, and leaves wherever a road comes
 * (`clearOfRoads`).
 */
export interface Scenery {
  patches: Patch[];
  /** Stall lines, fences and field lines on the ground, each a line and its colour. */
  lines: { points: Point[]; color: string; width: number; fine: boolean }[];
  cars: ParkedCar[];
  /** From the far side of the map to the near, so a nearer roof covers a further wall. */
  buildings: Building[];
  trees: Tree[];
}

/** A small seeded generator (mulberry32 over an FNV-1a hash of `seed`): the same town every time. */
export function seeded(seed: string): () => number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    hash = Math.imul(hash ^ seed.charCodeAt(i), 0x01000193);
  }
  let state = hash >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A zone as a box to build in: `along` metres of street front by `deep`
 * metres back from it. `at(a, d)` is the map point `a` metres along the front
 * and `d` metres back.
 */
export interface Plot {
  along: number;
  deep: number;
  /** How far the middle of the front is from the nearest street's middle line (infinite with no streets). */
  street: number;
  at: (a: number, d: number) => Point;
}

/**
 * The box round a zone, turned to its longest side, with its front on the
 * long side nearer a street (`streets`: the roads' middle lines).
 */
export function plotOf(zone: Zone, streets: readonly Point[][]): Plot | null {
  const points = zone.polygon;
  let best = 0;
  let ux = 1;
  let uy = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length > best) {
      best = length;
      ux = (b[0] - a[0]) / length;
      uy = (b[1] - a[1]) / length;
    }
  }
  if (best === 0) return null;
  // Across the long side: v is u turned a quarter.
  const vx = -uy;
  const vy = ux;
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const point of points) {
    const u = point[0] * ux + point[1] * uy;
    const v = point[0] * vx + point[1] * vy;
    minU = Math.min(minU, u);
    maxU = Math.max(maxU, u);
    minV = Math.min(minV, v);
    maxV = Math.max(maxV, v);
  }
  const along = maxU - minU;
  const deep = maxV - minV;
  if (along < 1 || deep < 1) return null;
  const corner = (u: number, v: number): Point => [u * ux + v * vx, u * uy + v * vy];
  // Which long side is the front: the one whose middle is nearer a street.
  const middle = (v: number) => corner((minU + maxU) / 2, v);
  const nearest = (point: Point) => {
    let least = Infinity;
    for (const street of streets) {
      for (let i = 1; i < street.length; i++) {
        least = Math.min(least, distanceToSegment(point, street[i - 1]!, street[i]!));
      }
    }
    return least;
  };
  const atMin = nearest(middle(minV));
  const atMax = nearest(middle(maxV));
  const frontAtMin = atMin <= atMax;
  return {
    along,
    deep,
    street: Math.min(atMin, atMax),
    at: (a, d) => corner(minU + a, frontAtMin ? minV + d : maxV - d),
  };
}

function distanceToSegment(point: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const squared = dx * dx + dy * dy;
  const t = squared
    ? Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / squared))
    : 0;
  return Math.hypot(point[0] - a[0] - t * dx, point[1] - a[1] - t * dy);
}

/** A box on a plot, from `a0` to `a1` along the front and `d0` to `d1` back from it. */
const box = (plot: Plot, a0: number, d0: number, a1: number, d1: number): Point[] => [
  plot.at(a0, d0),
  plot.at(a1, d0),
  plot.at(a1, d1),
  plot.at(a0, d1),
];

/** A building's wall: the outline round its roof and the roof moved by its height (down and to the right on screen). */
function wallOf(roof: readonly Point[], height: number): Point[] {
  const [right, down] = mapSize.buildings.sideOffset;
  return hull([
    ...roof,
    ...roof.map((point): Point => [point[0] + right * height, point[1] + down * height]),
  ]);
}

const pick = <T>(list: readonly T[], random: () => number): T =>
  list[Math.min(list.length - 1, Math.floor(random() * list.length))]!;

const HOUSE_ROOFS = Object.values(day.roof.house);
const SHOP_ROOFS = [
  day.roof.shop.terracotta,
  day.roof.shop.slate,
  day.roof.shop.ochre,
  day.roof.shop.sand,
  day.roof.shop.rose,
  day.roof.shop.lilac,
  day.roof.shop.cream,
];
const AWNINGS = Object.values(day.awning);
const CAR_BODIES = vehicleColor.day.carBodies;
/** A forecourt keeps this far from a street's middle line: clear of a two-lane road and its sidewalk. */
const FORECOURT_CLEAR_M = 6.5;

/** Houses along the front, a garden behind each: gable roofs, a driveway, a tree or two at the back. */
function homes(plot: Plot, random: () => number, out: Scenery): void {
  out.patches.push({ outline: box(plot, 0, 0, plot.along, plot.deep), color: day.lawn });
  const count = Math.max(1, Math.round(plot.along / 13));
  const lot = plot.along / count;
  for (let i = 0; i < count; i++) {
    const left = i * lot;
    const [light, mid, dark] = pick(HOUSE_ROOFS, random);
    const width = Math.min(lot - 3.4, 8 + random() * 2.5);
    const depth = Math.min(plot.deep - 8, 8.5 + random() * 2);
    if (width < 4 || depth < 4) continue;
    const front = 4 + random() * 1.5;
    const a0 = left + 1.2 + random() * Math.max(0, lot - width - 3.4);
    const roof = box(plot, a0, front, a0 + width, front + depth);
    // The ridge runs along the house's longer side; the far slope is the darker.
    const alongFront = width >= depth;
    const slope = alongFront
      ? box(plot, a0, front + depth / 2, a0 + width, front + depth)
      : box(plot, a0 + width / 2, front, a0 + width, front + depth);
    const ridge: [Point, Point] = alongFront
      ? [plot.at(a0, front + depth / 2), plot.at(a0 + width, front + depth / 2)]
      : [plot.at(a0 + width / 2, front), plot.at(a0 + width / 2, front + depth)];
    out.buildings.push({
      roof,
      roofColor: light,
      wall: wallOf(roof, mapSize.buildings.heightFactor.house),
      wallColor: dark,
      slope,
      slopeColor: mid,
      ridge,
    });
    // A driveway from the street to beside the house.
    const drive = a0 + width + 0.4;
    if (drive + 2.6 <= left + lot) {
      out.patches.push({
        outline: box(plot, drive, 0, drive + 2.6, front + depth * 0.7),
        color: day.driveway,
      });
    }
    // The fence between this garden and the next, and a tree or two at the back.
    if (i > 0) {
      out.lines.push({
        points: [plot.at(left, front + depth), plot.at(left, plot.deep)],
        color: day.fence,
        width: 0.25,
        fine: true,
      });
    }
    const garden = plot.deep - (front + depth);
    if (garden > 6) {
      const trees = random() < 0.5 ? 1 : 2;
      for (let k = 0; k < trees; k++) {
        out.trees.push({
          at: plot.at(
            left + lot * (0.25 + 0.5 * random()),
            front + depth + 3 + random() * (garden - 5),
          ),
          radius: 2.2 + random() * 0.6,
        });
      }
    }
  }
}

/** A terrace of shops built to the sidewalk, with awnings; behind them a paved lot with stalls and parked cars. */
function shops(plot: Plot, random: () => number, out: Scenery): void {
  // A paved forecourt from the shopfronts toward the street (01-tokens ›
  // map.forecourt: 9 m beside a big road), stopping short of the street's own sidewalk.
  const forecourt = Math.min(mapSize.forecourt.bufferNearArterial, plot.street - FORECOURT_CLEAR_M);
  if (forecourt > 1) {
    out.patches.push({ outline: box(plot, 0, -forecourt, plot.along, 0.6), color: day.forecourt });
  }
  const depth = Math.min(plot.deep * 0.45, 13 + random() * 3);
  const heights = mapSize.buildings.heightFactor.shop;
  let a = 0;
  while (a < plot.along - 5) {
    const width = Math.min(plot.along - a, 8 + random() * 9);
    const roof = box(plot, a, 0.6, a + width - 0.5, depth);
    const inset = mapSize.buildings.flatRoofInset;
    const units: Point[][] = [];
    const count = 1 + Math.floor(random() * 3);
    for (let k = 0; k < count; k++) {
      const ua = a + 1.5 + random() * Math.max(0.1, width - 4.5);
      const ud = 2.5 + random() * Math.max(0.1, depth - 6);
      units.push(box(plot, ua, ud, ua + 1.3, ud + 1.3));
    }
    const { depth: awningDeep, inset: awningIn, share } = mapSize.awning;
    const awningWide = (width - 0.5) * share;
    const awningFrom = a + (width - 0.5 - awningWide) / 2;
    out.buildings.push({
      roof,
      roofColor: pick(SHOP_ROOFS, random),
      wall: wallOf(roof, pick(heights, random)),
      wallColor: day.roof.shop.side,
      parapet: box(plot, a + inset, 0.6 + inset, a + width - 0.5 - inset, depth - inset),
      parapetColor: day.roof.shop.parapet,
      units,
      awning: box(
        plot,
        awningFrom,
        0.6 - awningDeep + awningIn,
        awningFrom + awningWide,
        0.6 + awningIn,
      ),
      awningColor: pick(AWNINGS, random),
    });
    a += width;
  }
  parking(plot, 2, depth + 2, plot.along - 2, plot.deep - 1, random, out);
}

/** A paved lot with rows of stalls across it, and cars in about half of them. */
function parking(
  plot: Plot,
  a0: number,
  d0: number,
  a1: number,
  d1: number,
  random: () => number,
  out: Scenery,
): void {
  const [stallWide, stallDeep] = mapSize.parking.stall;
  if (a1 - a0 < stallWide * 3 || d1 - d0 < stallDeep + 3) return;
  out.patches.push({ outline: box(plot, a0, d0, a1, d1), color: day.rearLot });
  const { aisle, parkedShare } = mapSize.parking;
  // Rows in pairs, back to back, an aisle between pairs; the first row against the shops' backs.
  let d = d0 + 0.6;
  let row = 0;
  while (d + stallDeep <= d1 - 0.4) {
    const stalls = Math.floor((a1 - a0 - 1) / stallWide);
    const from = a0 + (a1 - a0 - stalls * stallWide) / 2;
    for (let i = 0; i <= stalls; i++) {
      out.lines.push({
        points: [plot.at(from + i * stallWide, d), plot.at(from + i * stallWide, d + stallDeep)],
        color: day.marking,
        width: 0.12,
        fine: true,
      });
    }
    for (let i = 0; i < stalls; i++) {
      if (random() >= parkedShare) continue;
      const left = from + i * stallWide + 0.45;
      out.cars.push({
        outline: box(plot, left, d + 0.5, left + stallWide - 0.9, d + stallDeep - 0.5),
        color: pick(CAR_BODIES, random),
      });
    }
    row++;
    d += row % 2 === 1 ? stallDeep + aisle : stallDeep;
  }
}

/** One or two big flat roofs with seams across them, and a yard. */
function works(plot: Plot, random: () => number, out: Scenery): void {
  out.patches.push({ outline: box(plot, 0, 0, plot.along, plot.deep), color: day.paving });
  const sheds = plot.along > 60 ? 2 : 1;
  const each = plot.along / sheds;
  for (let i = 0; i < sheds; i++) {
    const a0 = i * each + 3;
    const a1 = (i + 1) * each - 3;
    const d0 = 5;
    const d1 = plot.deep - 4 - random() * 6;
    if (a1 - a0 < 6 || d1 - d0 < 6) continue;
    const roof = box(plot, a0, d0, a1, d1);
    const seams: [Point, Point][] = [];
    for (let seam = a0 + 6; seam < a1 - 2; seam += 6) {
      seams.push([plot.at(seam, d0), plot.at(seam, d1)]);
    }
    out.buildings.push({
      roof,
      roofColor: day.roof.industrial.roof,
      wall: wallOf(roof, mapSize.buildings.heightFactor.other),
      wallColor: day.roof.industrial.side,
      seams,
      seamColor: day.roof.industrial.line,
    });
  }
}

/** A school: a long gable roof, and a playing field with its lines. */
function school(plot: Plot, out: Scenery): void {
  out.patches.push({ outline: box(plot, 0, 0, plot.along, plot.deep), color: day.lawn });
  const wide = plot.along * 0.45;
  const roof = box(plot, 3, 5, 3 + wide, 5 + Math.min(16, plot.deep - 10));
  const back = 5 + Math.min(16, plot.deep - 10);
  out.buildings.push({
    roof,
    roofColor: day.roof.school.roof,
    wall: wallOf(roof, mapSize.buildings.heightFactor.other),
    wallColor: day.roof.school.side,
    slope: box(plot, 3, (5 + back) / 2, 3 + wide, back),
    slopeColor: day.roof.school.dark,
    ridge: [plot.at(3, (5 + back) / 2), plot.at(3 + wide, (5 + back) / 2)],
  });
  const f0 = wide + 8;
  if (plot.along - f0 > 20) {
    out.patches.push({
      outline: box(plot, f0, 4, plot.along - 3, plot.deep - 4),
      color: day.field.grass,
    });
    const mid = (f0 + plot.along - 3) / 2;
    out.lines.push(
      {
        points: [...box(plot, f0 + 2, 6, plot.along - 5, plot.deep - 6), plot.at(f0 + 2, 6)],
        color: day.field.line,
        width: 0.3,
        fine: true,
      },
      {
        points: [plot.at(mid, 6), plot.at(mid, plot.deep - 6)],
        color: day.field.line,
        width: 0.3,
        fine: true,
      },
    );
  }
}

/** A hospital (or a fire hall): one tall pale block with a cross on its roof, and a lot beside it. */
function hospital(plot: Plot, random: () => number, out: Scenery): void {
  out.patches.push({ outline: box(plot, 0, 0, plot.along, plot.deep), color: day.paving });
  const wide = plot.along * 0.5;
  const back = Math.min(plot.deep - 5, 24);
  const roof = box(plot, 4, 5, 4 + wide, back);
  const cx = 4 + wide / 2;
  const cy = (5 + back) / 2;
  out.buildings.push({
    roof,
    roofColor: day.roof.hospital.roof,
    wall: wallOf(roof, mapSize.buildings.heightFactor.apartments),
    wallColor: day.roof.hospital.side,
    cross: [
      box(plot, cx - 3.5, cy - 1.1, cx + 3.5, cy + 1.1),
      box(plot, cx - 1.1, cy - 3.5, cx + 1.1, cy + 3.5),
    ],
    crossColor: day.roof.hospital.cross,
  });
  parking(plot, wide + 9, 4, plot.along - 3, plot.deep - 3, random, out);
}

/** A park: grass, and trees scattered over it. */
function park(plot: Plot, random: () => number, out: Scenery): void {
  out.patches.push({ outline: box(plot, 0, 0, plot.along, plot.deep), color: day.park });
  const count = Math.round((plot.along * plot.deep) / 260);
  for (let i = 0; i < count; i++) {
    out.trees.push({
      at: plot.at(3 + random() * (plot.along - 6), 3 + random() * (plot.deep - 6)),
      radius: 2.4 + random() * 1.2,
    });
  }
}

/** What stands on every zone of a map. `streets` are the roads' middle lines. */
export function zoneScenery(zones: readonly Zone[], streets: readonly Point[][]): Scenery {
  const out: Scenery = { patches: [], lines: [], cars: [], buildings: [], trees: [] };
  for (const zone of zones) {
    const plot = plotOf(zone, streets);
    if (!plot) continue;
    const random = seeded(zone.id);
    switch (zone.landUse) {
      case 'residential':
        homes(plot, random, out);
        break;
      case 'commercial':
        shops(plot, random, out);
        break;
      case 'industrial':
      case 'depot':
        works(plot, random, out);
        break;
      case 'school':
        school(plot, out);
        break;
      case 'hospital':
      case 'fire_station':
        hospital(plot, random, out);
        break;
      case 'park':
        park(plot, random, out);
        break;
    }
  }
  // Far ones first: a nearer roof is drawn over a further building's wall.
  const south = (building: Building) => Math.max(...building.roof.map((point) => point[1]));
  out.buildings.sort((a, b) => south(a) - south(b));
  return out;
}

/** A road's edge for planting: its middle line, how far its paving reaches each side, and its class. */
export interface StreetEdge {
  spine: Point[];
  left: number;
  right: number;
  class: RoadClass;
}

/**
 * Trees along the streets (01-tokens › map.streetTrees): one every 12, 16 or
 * 20 m for a big, main or small road, in the sidewalk 1.15 m from the road's
 * edge, on both sides, keeping clear of each end's junction.
 */
export function streetTrees(streets: readonly StreetEdge[]): Tree[] {
  const { spacing, offsetFromRoadEdge, clearOfJunction } = mapSize.streetTrees;
  const trees: Tree[] = [];
  for (const street of streets) {
    const arterial = street.class === 'arterial';
    const step = spacing[street.class];
    const clear = arterial ? clearOfJunction.arterial : clearOfJunction.other;
    const length = lineLength(street.spine);
    if (length < 2 * clear + step / 2) continue;
    for (const side of [-1, 1] as const) {
      const out = (side < 0 ? street.left : street.right) + offsetFromRoadEdge;
      for (let along = clear; along <= length - clear; along += step) {
        const point = pointAlong(street.spine, along, side * out);
        if (point) trees.push({ at: point, radius: arterial ? 1.9 : 2.3 });
      }
    }
  }
  return trees;
}

/** A strip of paving: a lane's middle line and its width. */
export interface PavedStrip {
  points: readonly Point[];
  width: number;
}

/** A building or a parked car keeps this far from a road's sidewalk; a tree's trunk from the paving. */
const ROAD_CLEAR_M = 0.5;

/** The least distance between two segments: 0 where they cross. */
export function segmentDistance(a: Point, b: Point, c: Point, d: Point): number {
  const side = (p: Point, q: Point, r: Point) =>
    (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = side(c, d, a);
  const d2 = side(c, d, b);
  const d3 = side(a, b, c);
  const d4 = side(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return 0;
  }
  return Math.min(
    distanceToSegment(a, c, d),
    distanceToSegment(b, c, d),
    distanceToSegment(c, a, b),
    distanceToSegment(d, a, b),
  );
}

/** Whether a point is inside an outline (even-odd). */
export function insideOutline(point: Point, outline: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const a = outline[i]!;
    const b = outline[j]!;
    if (
      a[1] > point[1] !== b[1] > point[1] &&
      point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0]
    ) {
      inside = !inside;
    }
  }
  return inside;
}

/** The box round some points, grown by `by`. */
function boxOf(points: readonly Point[], by: number): [number, number, number, number] {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point[0]);
    minY = Math.min(minY, point[1]);
    maxX = Math.max(maxX, point[0]);
    maxY = Math.max(maxY, point[1]);
  }
  return [minX - by, minY - by, maxX + by, maxY + by];
}

const apart = (
  a: readonly [number, number, number, number],
  b: readonly [number, number, number, number],
) => a[2] < b[0] || b[2] < a[0] || a[3] < b[1] || b[3] < a[1];

/** Whether an outline comes within `reach` of a line: an edge near it, or the line wholly inside. */
function outlineNearLine(
  outline: readonly Point[],
  line: readonly Point[],
  reach: number,
): boolean {
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i]!;
    const b = outline[(i + 1) % outline.length]!;
    for (let k = 1; k < line.length; k++) {
      if (segmentDistance(a, b, line[k - 1]!, line[k]!) <= reach) return true;
    }
  }
  return line.length > 0 && insideOutline(line[0]!, outline);
}

/**
 * The town with everything gone that a road would run over or brush: a
 * building or a parked car within a lane's sidewalk (or in a junction's
 * paved middle), a tree whose trunk is on the sidewalk. So a road built
 * through a block is a road through a gap in it, not one under its roofs.
 * `strips` are every lane's paving; `junctions` the outlines of the
 * junctions' paved middles; `sidewalk` how wide the sidewalk beside a lane is.
 */
export function clearOfRoads(
  scenery: Scenery,
  strips: readonly PavedStrip[],
  junctions: readonly Point[][],
  sidewalk: number,
): Scenery {
  const lanes = strips.map((strip) => {
    const reach = strip.width / 2 + sidewalk + ROAD_CLEAR_M;
    return { points: strip.points, reach, box: boxOf(strip.points, reach) };
  });
  const middles = junctions
    .filter((outline) => outline.length >= 3)
    .map((outline) => ({ outline, box: boxOf(outline, sidewalk + ROAD_CLEAR_M) }));
  const onRoad = (outline: readonly Point[]): boolean => {
    const own = boxOf(outline, 0);
    return (
      lanes.some(
        (lane) => !apart(own, lane.box) && outlineNearLine(outline, lane.points, lane.reach),
      ) ||
      middles.some(
        (middle) =>
          !apart(own, middle.box) &&
          (outlineNearLine(
            outline,
            [...middle.outline, middle.outline[0]!],
            sidewalk + ROAD_CLEAR_M,
          ) ||
            insideOutline(outline[0]!, middle.outline)),
      )
    );
  };
  return {
    patches: scenery.patches,
    lines: scenery.lines,
    cars: scenery.cars.filter((car) => !onRoad(car.outline)),
    buildings: scenery.buildings.filter((building) => !onRoad(building.wall)),
    trees: offPaving(scenery.trees, strips, junctions, sidewalk),
  };
}

/**
 * The trees that are not in a road's way: none with its trunk within `margin`
 * metres of a lane's paving, or in a junction's paved middle. Street trees
 * stand in the sidewalk, so theirs is 0: they go only where a lane (a turn
 * bay, another road) has taken their place. A garden's or a park's trees keep
 * off the sidewalk too (`margin`: its width).
 */
export function offPaving(
  trees: readonly Tree[],
  strips: readonly PavedStrip[],
  junctions: readonly Point[][],
  margin = 0,
): Tree[] {
  const lanes = strips.map((strip) => {
    const reach = strip.width / 2 + margin + ROAD_CLEAR_M;
    return { points: strip.points, reach, box: boxOf(strip.points, reach) };
  });
  const middles = junctions
    .filter((outline) => outline.length >= 3)
    .map((outline) => ({ outline, box: boxOf(outline, 0) }));
  return trees.filter((tree) => {
    const at = tree.at;
    const own: [number, number, number, number] = [at[0], at[1], at[0], at[1]];
    for (const lane of lanes) {
      if (apart(own, lane.box)) continue;
      for (let k = 1; k < lane.points.length; k++) {
        if (distanceToSegment(at, lane.points[k - 1]!, lane.points[k]!) <= lane.reach) return false;
      }
    }
    return !middles.some((middle) => !apart(own, middle.box) && insideOutline(at, middle.outline));
  });
}

/** The point `along` metres down a line and `aside` metres to its right. */
function pointAlong(line: readonly Point[], along: number, aside: number): Point | null {
  let left = along;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!;
    const b = line[i]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length === 0) continue;
    if (left <= length) {
      const ux = (b[0] - a[0]) / length;
      const uy = (b[1] - a[1]) / length;
      return [a[0] + ux * left - uy * aside, a[1] + uy * left + ux * aside];
    }
    left -= length;
  }
  return null;
}
