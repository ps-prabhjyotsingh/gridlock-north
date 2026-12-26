import type { Point } from '@gridlock/contracts';
import type { Area } from './areas';

const METRES_PER_DEGREE = 111_320;

/**
 * Longitude and latitude to game metres: +x east, +y south, the origin at the
 * area's north-west corner. A flat map scaled at the area's middle, which over
 * a few kilometres is right to a few centimetres.
 */
export interface Projection {
  toGame(lon: number, lat: number): Point;
  widthM: number;
  heightM: number;
}

export function projectionOf(area: Area): Projection {
  const middle = (((area.north + area.south) / 2) * Math.PI) / 180;
  const perLon = METRES_PER_DEGREE * Math.cos(middle);
  const toGame = (lon: number, lat: number): Point => [
    (lon - area.west) * perLon,
    (area.north - lat) * METRES_PER_DEGREE,
  ];
  const [widthM, heightM] = toGame(area.east, area.south);
  return { toGame, widthM, heightM };
}
