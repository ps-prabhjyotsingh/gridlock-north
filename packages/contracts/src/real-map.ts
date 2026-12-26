import { z } from 'zod';
import { IdSchema, PointSchema } from './common';
import { RoadNetworkSchema } from './network';

// A real neighbourhood as a file (C16, M2): what `tools/osm-import` writes and
// the app loads. Its road network is an ordinary one, which the worker runs
// and the player edits. Its scenery is only for drawing: it never goes to the
// worker or into a save, and nothing in it changes how cars drive.

/** An outline: its corners in order, the first not repeated at the end. It may reach past the map's bounds. */
const OutlineSchema = z.array(PointSchema).min(3).max(1024);

/**
 * How a building looks (docs/design/handoff/10-real-maps.md, Buildings). What
 * happens in it is its zone's business, not the drawing's.
 * - `shed`: a garage, shed or roof too small to be anyone's home.
 * - `shop`: shops, offices, civic buildings and stations.
 * - `industrial`: works, warehouses and sports centres.
 */
export const RealBuildingKindSchema = z.enum([
  'house',
  'shed',
  'apartments',
  'shop',
  'industrial',
  'school',
  'church',
]);

export const RealBuildingSchema = z.object({
  kind: RealBuildingKindSchema,
  outline: OutlineSchema,
});

/** Ground that is drawn, from the bottom up in the order listed. Land use never tints the ground. */
export const RealAreaKindSchema = z.enum([
  'park',
  'cemetery',
  'woods',
  'scrub',
  'pitch',
  'playground',
  'parking',
  'water',
]);

export const RealAreaSchema = z.object({
  kind: RealAreaKindSchema,
  outline: OutlineSchema,
  /** Parts left out, such as an island in a river. Omitted: none. */
  holes: z.array(OutlineSchema).min(1).max(64).optional(),
});

/**
 * Lines on the ground. Cars don't drive on any of them: a driveway that is a
 * leg of a junction is a road in the network instead.
 * - `river` and `stream`: water mapped as a line rather than an area.
 * - `parking_aisle`: stalls are drawn along it, inside `parking` areas.
 */
export const RealLineKindSchema = z.enum([
  'river',
  'stream',
  'driveway',
  'parking_aisle',
  'footway',
  'rail',
]);

export const RealLineSchema = z.object({
  kind: RealLineKindSchema,
  points: z.array(PointSchema).min(2).max(1024),
});

export const RealScenerySchema = z.object({
  buildings: z.array(RealBuildingSchema).max(10_000),
  areas: z.array(RealAreaSchema).max(5000),
  lines: z.array(RealLineSchema).max(10_000),
});

/**
 * Where the map data comes from. `attribution` is shown on screen, as
 * written, whenever the map is (the licence asks for it), so it isn't
 * translated.
 */
export const MapCreditSchema = z.object({
  attribution: z.string().min(1).max(200),
  /** The licence's SPDX id, such as `ODbL-1.0`. */
  licence: z.string().min(1).max(64),
  /** The day the data was downloaded. */
  downloaded: z.iso.date(),
});

export const RealMapSchema = z.object({
  version: z.literal(1),
  /** The `mapId` of a scenario's `curated` map. */
  id: IdSchema,
  /** The neighbourhood's name, such as "Streetsville, Mississauga": a place name, so it isn't translated. */
  name: z.string().min(1).max(80).regex(/\S/, 'A name has a visible character'),
  credit: MapCreditSchema,
  network: RoadNetworkSchema,
  scenery: RealScenerySchema,
});

export type RealBuildingKind = z.infer<typeof RealBuildingKindSchema>;
export type RealBuilding = z.infer<typeof RealBuildingSchema>;
export type RealAreaKind = z.infer<typeof RealAreaKindSchema>;
export type RealArea = z.infer<typeof RealAreaSchema>;
export type RealLineKind = z.infer<typeof RealLineKindSchema>;
export type RealLine = z.infer<typeof RealLineSchema>;
export type RealScenery = z.infer<typeof RealScenerySchema>;
export type MapCredit = z.infer<typeof MapCreditSchema>;
export type RealMap = z.infer<typeof RealMapSchema>;
