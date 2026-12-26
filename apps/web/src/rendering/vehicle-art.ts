import { AgentFlag, AgentKind } from '@gridlock/contracts';
import { Graphics, Rectangle, type Application, type Texture } from 'pixi.js';
import { mapTokens } from '../theme/map-tokens';

// Vehicles and walkers, drawn in code (the maintainer's decision, 2026-11-15)
// in three layers that share one frame, so their sprites line up: a white
// body the renderer tints (each car its own colour, chaos, crashes); its
// details, untinted (glass, a truck's cab, markings, the outline, a wreck's
// cross or a breakdown's triangle); and its lamps (brake lights, indicators,
// hazards), shown only while lit. Every texture's +x is the vehicle's front
// and +y its right-hand side. Drawing only: nothing here goes back to the sim.

/** Detail textures for each kind: intact, crashed, broken down (agent-style `agentState`). */
export const DETAIL_STATES = 3;

/**
 * Lamp textures for each kind, in this order. The light bars across the roof:
 * an emergency vehicle's red and blue, swapping sides (`sirenA`, `sirenB`); a
 * tow truck's or road crew's amber, whole and then at its ends (`workA`, `workB`).
 */
export const LAMPS = [
  'brake',
  'left',
  'right',
  'hazard',
  'brakeLeft',
  'brakeRight',
  'sirenA',
  'sirenB',
  'workA',
  'workB',
] as const;
export type Lamp = (typeof LAMPS)[number];

export interface VehicleArt {
  /** One a kind, white, for tinting. */
  bodies: Texture[];
  /** `kind * DETAIL_STATES + state`. */
  details: Texture[];
  /** `kind * LAMPS.length + lamp`; walkers have none. */
  lamps: (Texture | null)[];
}

/**
 * Which lamps a vehicle shows now, or null for none. Indicators and hazards
 * blink every `flashSeconds` of real time (`now`, in seconds), unless
 * `steady` (the player prefers reduced motion), when they stay on.
 */
export function lampFor(kind: number, flags: number, now: number, steady: boolean): number | null {
  if (kind === AgentKind.pedestrian || flags & AgentFlag.parked) return null;
  const blinkOn = steady || Math.floor(now / mapTokens.agents.flashSeconds) % 2 === 0;
  // Flashing lights or a siren: the roof's light bar, by the real clock; with
  // less motion, a steady split (red and blue) or a steady amber bar.
  if (flags & (AgentFlag.lights | AgentFlag.siren)) {
    const work = kind === AgentKind.towTruck || kind === AgentKind.roadCrew;
    return LAMPS.indexOf(work ? (blinkOn ? 'workA' : 'workB') : blinkOn ? 'sirenA' : 'sirenB');
  }
  if (flags & (AgentFlag.crashed | AgentFlag.brokenDown | AgentFlag.doubleParked)) {
    return blinkOn ? LAMPS.indexOf('hazard') : null;
  }
  const braking = (flags & (AgentFlag.braking | AgentFlag.stopped)) !== 0;
  const left = blinkOn && (flags & AgentFlag.indicatingLeft) !== 0;
  const right = blinkOn && (flags & AgentFlag.indicatingRight) !== 0;
  if (left) return LAMPS.indexOf(braking ? 'brakeLeft' : 'left');
  if (right) return LAMPS.indexOf(braking ? 'brakeRight' : 'right');
  return braking ? LAMPS.indexOf('brake') : null;
}

/**
 * How many times life size vehicles are drawn at `scale` points to a metre:
 * enough that a car is never under `vehicleMinPoints` long on screen, at any
 * zoom (the maintainer, 2026-11-18: the 9-point minimum wins over a cap on
 * growth, so cars stay readable zoomed out, chunkier than their roads).
 */
export function vehicleGrow(scale: number): number {
  const { vehicleMinPoints, vehicleLength } = mapTokens.map;
  return Math.max(1, vehicleMinPoints / (vehicleLength * scale));
}

type Box = { length: number; width: number };

/** The body's outline, which the body fills and the details stroke. */
function bodyShape(g: Graphics, kind: number, { length: l, width: w }: Box): void {
  switch (kind) {
    case AgentKind.pedestrian:
      g.circle(l / 2, w / 2, w / 2);
      return;
    case AgentKind.car:
      g.roundRect(0, 0, l, w, w * 0.32);
      return;
    case AgentKind.truck:
      // A long trailer, a gap, and the cab in front.
      g.roundRect(0, 0, l * 0.72, w, 0.2).roundRect(l * 0.75, w * 0.06, l * 0.25, w * 0.88, 0.4);
      return;
    default:
      g.roundRect(0, 0, l, w, w * 0.18);
  }
}

/** A windscreen across the front, `from` to `to` of the length. */
function windscreen(g: Graphics, { length: l, width: w }: Box, from: number, to: number): void {
  g.poly([l * from, w * 0.12, l * to, w * 0.2, l * to, w * 0.8, l * from, w * 0.88]).fill(
    mapTokens.color.glass,
  );
}

function details(g: Graphics, kind: number, box: Box, state: number): void {
  const { length: l, width: w } = box;
  const c = mapTokens.color;
  switch (kind) {
    case AgentKind.car:
      windscreen(g, box, 0.58, 0.75);
      g.rect(l * 0.1, w * 0.2, l * 0.11, w * 0.6).fill(c.glass);
      g.rect(l * 0.3, w * 0.24, l * 0.18, w * 0.14).fill({ color: c.glint, alpha: 0.55 });
      break;
    case AgentKind.van:
      windscreen(g, box, 0.83, 0.93);
      g.rect(l * 0.08, w * 0.22, l * 0.6, w * 0.1).fill({ color: c.glint, alpha: 0.5 });
      break;
    case AgentKind.truck:
      g.roundRect(l * 0.75, w * 0.06, l * 0.25, w * 0.88, 0.4).fill(c.truckCab);
      g.rect(l * 0.92, w * 0.16, l * 0.05, w * 0.68).fill(c.glass);
      break;
    case AgentKind.ambulance:
      windscreen(g, box, 0.83, 0.93);
      g.rect(l * 0.04, w * 0.42, l * 0.76, w * 0.16).fill(c.ambulanceStripe);
      g.rect(l * 0.36, w * 0.2, w * 0.2, w * 0.6).fill(c.ambulanceStripe);
      break;
    case AgentKind.fireTruck:
      windscreen(g, box, 0.86, 0.94);
      // A ladder along the roof.
      g.moveTo(l * 0.08, w * 0.34)
        .lineTo(l * 0.74, w * 0.34)
        .moveTo(l * 0.08, w * 0.66)
        .lineTo(l * 0.74, w * 0.66);
      for (let x = 0.12; x < 0.74; x += 0.08) g.moveTo(l * x, w * 0.34).lineTo(l * x, w * 0.66);
      g.stroke({ color: c.vehicleMark, width: w * 0.06 });
      break;
    case AgentKind.towTruck:
      windscreen(g, box, 0.84, 0.93);
      g.rect(l * 0.04, w * 0.14, l * 0.56, w * 0.72).fill(c.towBed);
      g.moveTo(l * 0.04, w * 0.5)
        .lineTo(l * 0.6, w * 0.5)
        .stroke({
          color: c.towTruck,
          width: w * 0.08,
        });
      break;
    case AgentKind.roadCrew:
      windscreen(g, box, 0.84, 0.93);
      // A white chevron at the back, pointing forward.
      g.poly([l * 0.06, w * 0.15, l * 0.2, w * 0.5, l * 0.06, w * 0.85]).stroke({
        color: c.glint,
        width: w * 0.12,
        join: 'miter',
      });
      break;
  }
  bodyShape(g, kind, box);
  g.stroke({ color: c.vehicleMark, width: kind === AgentKind.pedestrian ? w * 0.16 : 0.16 });
  if (state === 1) {
    g.moveTo(0, 0)
      .lineTo(l, w)
      .moveTo(0, w)
      .lineTo(l, 0)
      .stroke({ color: c.vehicleMark, width: w * 0.22 });
  } else if (state === 2) {
    g.poly([l / 2, w * 0.1, l * 0.3, w * 0.9, l * 0.7, w * 0.9]).stroke({
      color: c.vehicleMark,
      width: w * 0.14,
    });
  }
}

function lamps(g: Graphics, { length: l, width: w }: Box, lamp: Lamp): void {
  const c = mapTokens.color;
  const brake = lamp === 'brake' || lamp === 'brakeLeft' || lamp === 'brakeRight';
  if (brake) {
    // Two red bars across the back, standing a little proud of it.
    g.rect(-0.12, w * 0.06, 0.32, w * 0.26)
      .rect(-0.12, w * 0.68, 0.32, w * 0.26)
      .fill(c.brakeLight);
  }
  const sides: number[] = [];
  if (lamp === 'left' || lamp === 'brakeLeft' || lamp === 'hazard') sides.push(0);
  if (lamp === 'right' || lamp === 'brakeRight' || lamp === 'hazard') sides.push(w);
  const radius = Math.max(0.3, w * 0.17);
  for (const y of sides) g.circle(l - 0.1, y, radius).circle(0.1, y, radius);
  if (sides.length > 0) g.fill(c.indicator);
  // The light bar: across the roof, a little ahead of the middle.
  const x = l * 0.55;
  const depth = mapTokens.agents.lightBarDepth;
  const reach = w * mapTokens.agents.lightBarShare;
  const top = (w - reach) / 2;
  if (lamp === 'sirenA' || lamp === 'sirenB') {
    const [first, second] =
      lamp === 'sirenA' ? [c.flashRed, c.flashBlue] : [c.flashBlue, c.flashRed];
    g.rect(x, top, depth, reach / 2).fill(first);
    g.rect(x, top + reach / 2, depth, reach / 2).fill(second);
  } else if (lamp === 'workA') {
    g.rect(x, top, depth, reach).fill(c.flashAmber);
  } else if (lamp === 'workB') {
    g.rect(x, top, depth, reach / 4)
      .rect(x, top + (reach * 3) / 4, depth, reach / 4)
      .fill(c.flashAmber);
  }
}

export function vehicleArt(app: Application): VehicleArt {
  const { lengths, widths } = mapTokens.agents;
  const padding = mapTokens.map.vehicleTexturePadding;
  const bake = (g: Graphics, box: Box): Texture => {
    const texture = app.renderer.generateTexture({
      target: g,
      resolution: mapTokens.map.vehicleTextureResolution,
      frame: new Rectangle(-padding, -padding, box.length + 2 * padding, box.width + 2 * padding),
    });
    g.destroy();
    return texture;
  };
  const art: VehicleArt = { bodies: [], details: [], lamps: [] };
  for (let kind = 0; kind < lengths.length; kind++) {
    const box = { length: lengths[kind]!, width: widths[kind]! };
    const body = new Graphics();
    bodyShape(body, kind, box);
    art.bodies.push(bake(body.fill(mapTokens.color.texture), box));
    for (let state = 0; state < DETAIL_STATES; state++) {
      const g = new Graphics();
      details(g, kind, box, state);
      art.details.push(bake(g, box));
    }
    for (const lamp of LAMPS) {
      if (kind === AgentKind.pedestrian) {
        art.lamps.push(null);
        continue;
      }
      const g = new Graphics();
      lamps(g, box, lamp);
      art.lamps.push(bake(g, box));
    }
  }
  return art;
}
