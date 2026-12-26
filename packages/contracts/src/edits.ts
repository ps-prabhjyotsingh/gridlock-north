import { z } from 'zod';
import { IdSchema, PointSchema } from './common';
import { MidblockCrossingSchema, RoadEndSchema, SpeedZoneSchema } from './features';
import { IntersectionControlSchema, RoadClassSchema, SpeedLimitKmhSchema } from './lane-graph';
import { NetworkLaneSchema, NetworkNodeSchema, NetworkRoadSchema } from './network';

// Edits to the road network (C1). The editor sends them in `edit` and `quote`
// commands; the worker applies them in order, all or nothing, and answers
// with the edits that undo them. New nodes and roads take ids the editor
// chooses, so one batch can add nodes and then roads between them; the worker
// rejects duplicates. Splitting a road is a batch too: remove it, add a node,
// add the two halves. A split copies the road's name, truck ban and no-parking
// to both halves, its `fromEnd` to the first and its `toEnd` to the second,
// and each midblock crossing to the half it falls in (measured afresh).
//
// M2's tools (C9) add speed zones, crossings and rules. A road's rules and
// crossings go with it when it is removed and come back with it on undo.

export const DirectionSchema = z.enum(['forward', 'backward']);

/** Which end of a road: `from` is where it meets `fromNodeId`. */
export const RoadEndNameSchema = z.enum(['from', 'to']);

export const EditSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('addNode'), node: NetworkNodeSchema }),
  z.object({ op: z.literal('moveNode'), nodeId: IdSchema, position: PointSchema }),
  /** Only a node no road uses can be removed; remove its roads first in the same batch. */
  z.object({ op: z.literal('removeNode'), nodeId: IdSchema }),
  z.object({ op: z.literal('addRoad'), road: NetworkRoadSchema }),
  z.object({ op: z.literal('removeRoad'), roadId: IdSchema }),
  /** Replace the road's bend points; an empty list makes it straight. */
  z.object({ op: z.literal('reshapeRoad'), roadId: IdSchema, via: z.array(PointSchema).max(64) }),
  /**
   * Change the road's class, speed limit, lane width, truck ban or curb
   * parking; fields left out stay as they are.
   */
  z.object({
    op: z.literal('updateRoad'),
    roadId: IdSchema,
    class: RoadClassSchema.optional(),
    speedLimitKmh: SpeedLimitKmhSchema.optional(),
    laneWidthM: NetworkRoadSchema.shape.laneWidthM.optional(),
    truckBan: z.boolean().optional(),
    noParking: z.boolean().optional(),
  }),
  /**
   * Replace one end's crossing and turn rules (C7 `RoadEnd`), as setLanes
   * replaces lanes: settings left out are cleared, so `{}` clears them all.
   */
  z.object({
    op: z.literal('setRoadEnd'),
    roadId: IdSchema,
    end: RoadEndNameSchema,
    settings: RoadEndSchema,
  }),
  /** Replace the road's midblock crossings; an empty list removes them all. */
  z.object({
    op: z.literal('setMidblockCrossings'),
    roadId: IdSchema,
    crossings: z.array(MidblockCrossingSchema).max(8),
  }),
  /** Change a node's settings other than its control; fields left out stay as they are. */
  z.object({
    op: z.literal('updateNode'),
    nodeId: IdSchema,
    walkersFirst: z.boolean().optional(),
  }),
  z.object({ op: z.literal('addSpeedZone'), zone: SpeedZoneSchema }),
  /** Replace a speed zone, matched by its id, with a new shape, limit or labels. */
  z.object({ op: z.literal('updateSpeedZone'), zone: SpeedZoneSchema }),
  z.object({ op: z.literal('removeSpeedZone'), zoneId: IdSchema }),
  /**
   * Replace every lane in one direction, listed from the left. Lanes have no
   * ids of their own: tools build the new list from the old one, and undo
   * sends the old list back. An empty `backward` list makes the road one-way.
   */
  z.object({
    op: z.literal('setLanes'),
    roadId: IdSchema,
    direction: DirectionSchema,
    lanes: z.array(NetworkLaneSchema).max(6),
  }),
  /**
   * Swap the road's ends, so a one-way road runs the other way. Its
   * `fromEnd` and `toEnd` swap too, and midblock crossings are measured from
   * the new `fromNodeId`.
   */
  z.object({ op: z.literal('reverseRoad'), roadId: IdSchema }),
  /**
   * Set a node's control. It replaces the control and all its settings:
   * fields left out are cleared, and the worker fills its defaults. Walkers
   * first and the roads' end rules stay as they are, except that leaving a
   * signal clears `noRightOnRed` on the roads arriving there (its inverse
   * puts them back).
   */
  z.object({
    op: z.literal('setControl'),
    nodeId: IdSchema,
    control: IntersectionControlSchema,
    priorityRoadIds: NetworkNodeSchema.shape.priorityRoadIds,
    signalPlan: NetworkNodeSchema.shape.signalPlan,
    roundaboutRadiusM: NetworkNodeSchema.shape.roundaboutRadiusM,
  }),
]);

/** One request carries one edit or a batch, such as everything the grid tool lays out. */
export const EditBatchSchema = z.array(EditSchema).min(1).max(2000);

/** Why the worker refused an edit or a quote. The UI shows the translation `edit.rejected.<reason>`. */
export const EditRejectReasonSchema = z.enum([
  /** The loaded map isn't an editable road network. */
  'no_network',
  /** A node or road the edit names doesn't exist. */
  'unknown_id',
  /** A new node or road reuses an existing id. */
  'duplicate_id',
  /** Roads still use the node being removed. */
  'node_in_use',
  /** The junctions at the road's ends leave no room for its lanes. */
  'road_too_short',
  /** A lane list breaks a lane rule: a turn bay on a middle lane, no full-length lane, or a repeated arrow. */
  'invalid_lanes',
  /**
   * A control's settings don't fit the junction: a priority or signal road that doesn't meet it or
   * can't arrive there, a road listed twice in a phase, or a setting on the wrong control.
   */
  'invalid_control',
  /**
   * The result would break another road-network rule (see
   * `findRoadNetworkIssues`), or a crossing doesn't fit its road: past its
   * end, or too close to a junction or another crossing.
   */
  'invalid_network',
  /**
   * The batch's total cost is more than the money left (C15). Only an `edit`
   * is refused for this; a `quote` still answers with the cost, so the app
   * can say how much is missing.
   */
  'over_budget',
  /**
   * The run has ended (C15): no `edit` applies until a `rewind` or a `load`.
   * A `quote` still answers.
   */
  'run_ended',
]);

export type Direction = z.infer<typeof DirectionSchema>;
export type RoadEndName = z.infer<typeof RoadEndNameSchema>;
export type Edit = z.infer<typeof EditSchema>;
export type EditRejectReason = z.infer<typeof EditRejectReasonSchema>;
