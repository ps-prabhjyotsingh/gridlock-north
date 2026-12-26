import type { Point, Zone } from '@gridlock/contracts';

/** A zone's centre: its polygon's centroid, or its corners' mean when it has no area (+ − × ÷ only). */
export function zoneCentre(zone: Zone): Point {
  const corners = zone.polygon;
  let area = 0;
  let cx = 0;
  let cy = 0;
  corners.forEach(([x0, y0], k) => {
    const [x1, y1] = corners[(k + 1) % corners.length]!;
    const cross = x0 * y1 - x1 * y0;
    area += cross;
    cx += (x0 + x1) * cross;
    cy += (y0 + y1) * cross;
  });
  if (area === 0) {
    return [
      corners.reduce((sum, [x]) => sum + x, 0) / corners.length,
      corners.reduce((sum, [, y]) => sum + y, 0) / corners.length,
    ];
  }
  return [cx / (3 * area), cy / (3 * area)];
}
