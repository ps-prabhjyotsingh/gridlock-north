import type { Point } from '@gridlock/contracts';
import { distance } from '@gridlock/geometry';

// Plain shape maths for buildings and grounds. A ring is a closed outline
// whose first corner isn't repeated at the end.

export type Ring = Point[];

export interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** A ring's area, whichever way it runs. */
export function areaOf(ring: readonly Point[]): number {
  let twice = 0;
  ring.forEach(([x0, y0], i) => {
    const [x1, y1] = ring[(i + 1) % ring.length]!;
    twice += x0 * y1 - x1 * y0;
  });
  return Math.abs(twice) / 2;
}

/** The corners' mean: close enough to the middle of anything the size of a building. */
export function middleOf(points: readonly Point[]): Point {
  return [
    points.reduce((sum, p) => sum + p[0], 0) / points.length,
    points.reduce((sum, p) => sum + p[1], 0) / points.length,
  ];
}

/** The centroid, as the sim finds a zone's centre. */
export function centreOf(ring: readonly Point[]): Point {
  let [twice, cx, cy] = [0, 0, 0];
  ring.forEach(([x0, y0], i) => {
    const [x1, y1] = ring[(i + 1) % ring.length]!;
    const cross = x0 * y1 - x1 * y0;
    twice += cross;
    cx += (x0 + x1) * cross;
    cy += (y0 + y1) * cross;
  });
  return twice === 0 ? middleOf(ring) : [cx / (3 * twice), cy / (3 * twice)];
}

export function isInside([x, y]: Point, ring: readonly Point[]): boolean {
  let inside = false;
  ring.forEach(([x0, y0], i) => {
    const [x1, y1] = ring[(i + 1) % ring.length]!;
    if (y0 > y !== y1 > y && x < ((x1 - x0) * (y - y0)) / (y1 - y0) + x0) inside = !inside;
  });
  return inside;
}

/** The nearest place on a line: how far off it is, and how far along the line. */
export function nearestOn(p: Point, line: readonly Point[]): { off: number; along: number } {
  let best = { off: Number.POSITIVE_INFINITY, along: 0 };
  let before = 0;
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1]!, line[i]!];
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const square = dx * dx + dy * dy;
    const t =
      square === 0
        ? 0
        : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / square));
    const off = distance(p, [a[0] + dx * t, a[1] + dy * t]);
    const length = Math.sqrt(square);
    if (off < best.off) best = { off, along: before + length * t };
    before += length;
  }
  return best;
}

/** The smallest outline with no dents round all the points (monotone chain). */
export function hullOf(points: readonly Point[]): Ring {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: readonly Point[]): Point[] => {
    const out: Point[] = [];
    for (const p of list) {
      while (out.length > 1) {
        const [a, b] = [out.at(-2)!, out.at(-1)!];
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break;
        out.pop();
      }
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

const SIDES: readonly { axis: 0 | 1; edge: keyof Box; above: boolean }[] = [
  { axis: 0, edge: 'minX', above: true },
  { axis: 0, edge: 'maxX', above: false },
  { axis: 1, edge: 'minY', above: true },
  { axis: 1, edge: 'maxY', above: false },
];

const cutAt = (a: Point, b: Point, axis: 0 | 1, value: number): Point => {
  const t = (value - a[axis]) / (b[axis] - a[axis]);
  const cut: Point = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  cut[axis] = value;
  return cut;
};

/** The part of a ring in the box (Sutherland–Hodgman); empty if there is none. */
export function clipRing(ring: readonly Point[], box: Box): Ring {
  let points = [...ring];
  for (const { axis, edge, above } of SIDES) {
    const value = box[edge];
    const isIn = (p: Point): boolean => (above ? p[axis] >= value : p[axis] <= value);
    points = points.flatMap((p, i) => {
      const before = points[(i + points.length - 1) % points.length]!;
      const out: Point[] = [];
      if (isIn(p) !== isIn(before)) out.push(cutAt(before, p, axis, value));
      if (isIn(p)) out.push(p);
      return out;
    });
  }
  return points.length < 3 ? [] : points;
}

/** The parts of a line in the box. */
export function clipLine(line: readonly Point[], box: Box): Point[][] {
  const runs: Point[][] = [];
  for (let i = 1; i < line.length; i++) {
    let [a, b]: [Point, Point] = [line[i - 1]!, line[i]!];
    let gone = false;
    for (const { axis, edge, above } of SIDES) {
      const value = box[edge];
      const isIn = (p: Point): boolean => (above ? p[axis] >= value : p[axis] <= value);
      if (!isIn(a) && !isIn(b)) gone = true;
      else if (!isIn(a)) a = cutAt(a, b, axis, value);
      else if (!isIn(b)) b = cutAt(a, b, axis, value);
    }
    if (gone) continue;
    const last = runs.at(-1);
    if (last && distance(last.at(-1)!, a) < 0.01) last.push(b);
    else runs.push([a, b]);
  }
  return runs;
}

/** Joins open lines that share end points into rings; whatever doesn't close is left out. */
export function ringsOf(lines: readonly (readonly number[])[]): number[][] {
  const left = lines.filter((line) => line.length > 1).map((line) => [...line]);
  const rings: number[][] = [];
  while (left.length > 0) {
    const ring = left.shift()!;
    while (ring[0] !== ring.at(-1)) {
      const end = ring.at(-1)!;
      const i = left.findIndex((line) => line[0] === end || line.at(-1) === end);
      if (i < 0) break;
      const [next] = left.splice(i, 1);
      ring.push(...(next![0] === end ? next! : next!.reverse()).slice(1));
    }
    if (ring.length > 3 && ring[0] === ring.at(-1)) rings.push(ring.slice(0, -1));
  }
  return rings;
}
