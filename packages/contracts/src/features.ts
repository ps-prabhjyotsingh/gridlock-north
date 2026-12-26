import { z } from 'zod';
import { IdSchema, PointSchema } from './common';
import { SpeedLimitKmhSchema } from './lane-graph';

// Map features a road network carries besides roads, junctions and zones (C7,
// M2). Rules and crossings that belong to a road live on the road itself (see
// network.ts), so they go when the road goes; speed zones and parking lots are
// areas of their own.

/**
 * - `crosswalk`: pedestrians cross with the parallel green at signals, and
 *   when clear elsewhere; turning drivers yield to anyone in their path.
 * - `crossover` (HTA s. 140): drivers stop and wait until the pedestrian has
 *   crossed the whole road.
 * - `school_crossing`: a crossing guard stops traffic at school times.
 */
export const CrossingKindSchema = z.enum(['crosswalk', 'crossover', 'school_crossing']);

/**
 * Settings for one end of a road, where its lanes arrive at the junction
 * (`fromEnd` at `fromNodeId`, `toEnd` at `toNodeId`).
 */
export const RoadEndSchema = z.object({
  /**
   * A marked crossing across this road where it meets the junction. Every
   * leg of a signal has a crosswalk without one; listing one there changes
   * nothing.
   */
  crossing: CrossingKindSchema.optional(),
  /**
   * Traffic arriving here waits for green to turn right. Signals only: a
   * control change away from a signal clears it.
   */
  noRightOnRed: z.boolean().optional(),
  /** Traffic arriving here may not turn left (or U-turn). */
  noLeftTurn: z.boolean().optional(),
});

/**
 * A crossing between junctions, measured along the road's centreline from
 * `fromNodeId`: strictly inside the road, at most one per position.
 */
export const MidblockCrossingSchema = z.object({
  kind: CrossingKindSchema.exclude(['crosswalk']),
  distanceM: z.number().positive(),
});

/**
 * An area with its own speed limit (decision 15). A road belongs to a zone
 * when the midpoint of its centreline is inside the polygon, so roads drawn
 * later inside a zone take its limit too; where zones overlap, the lowest
 * limit wins. Speeders still exceed it.
 */
export const SpeedZoneSchema = z
  .object({
    id: IdSchema,
    polygon: z.array(PointSchema).min(3).max(64),
    /** Omitted: the zone only carries a label (a community safety zone that keeps the limits). */
    limitKmh: SpeedLimitKmhSchema.optional(),
    /** A school zone: the limit applies only at the rules pack's school times. */
    schoolTimesOnly: z.boolean().optional(),
    /** A community safety zone (HTA s. 214.1): a label on the map, nothing more. */
    communitySafety: z.boolean().optional(),
  })
  .refine((zone) => zone.limitKmh !== undefined || zone.communitySafety === true, {
    message: 'A speed zone needs a limit or the community safety label',
  })
  .refine((zone) => !zone.schoolTimesOnly || zone.limitKmh !== undefined, {
    message: 'A school zone needs a limit',
    path: ['schoolTimesOnly'],
  });

/**
 * A parking lot or garage (decision 13). Cars inside aren't sent in frames;
 * `inspect` shows how full it is.
 */
export const ParkingLotSchema = z.object({
  id: IdSchema,
  kind: z.enum(['lot', 'garage']),
  polygon: z.array(PointSchema).min(3).max(64),
  capacity: z.number().int().min(1).max(5000),
  /** Only trips to this zone park here. Omitted: a public lot. */
  zoneId: IdSchema.optional(),
  /** The road its entrance is on. Omitted: the road nearest the lot's centre. */
  entranceRoadId: IdSchema.optional(),
});

export type CrossingKind = z.infer<typeof CrossingKindSchema>;
export type RoadEnd = z.infer<typeof RoadEndSchema>;
export type MidblockCrossing = z.infer<typeof MidblockCrossingSchema>;
export type SpeedZone = z.infer<typeof SpeedZoneSchema>;
export type ParkingLot = z.infer<typeof ParkingLotSchema>;
