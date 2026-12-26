import { z } from 'zod';
import { BoundsSchema, IdSchema, PointSchema } from './common';
import { indexById, type ContractIssue } from './issues';

export const RoadClassSchema = z.enum(['local', 'collector', 'arterial']);
export const IntersectionControlSchema = z.enum([
  'none',
  'stop',
  'all_way_stop',
  'signal',
  'roundabout',
]);
/** `connector` lanes are turn movements through an intersection. */
export const LaneKindSchema = z.enum(['driving', 'turn', 'connector']);
export const MovementSchema = z.enum(['left', 'through', 'right', 'u_turn']);
/**
 * What a zone is. A few are also depots (decision 6): ambulances start at a
 * `hospital`, fire trucks at a `fire_station`, and tow trucks and road crews
 * at a `depot` (the tow yard).
 */
export const LandUseSchema = z.enum([
  'residential',
  'commercial',
  'industrial',
  'school',
  'hospital',
  'fire_station',
  'depot',
  'park',
]);

export const SpeedLimitKmhSchema = z.number().positive().max(130);

export const RoadSchema = z.object({
  id: IdSchema,
  class: RoadClassSchema,
  oneWay: z.boolean(),
  speedLimitKmh: SpeedLimitKmhSchema,
  fromNodeId: IdSchema,
  toNodeId: IdSchema,
  /** Centreline from `fromNodeId` to `toNodeId`. */
  centreline: z.array(PointSchema).min(2),
  laneIds: z.array(IdSchema).min(1),
});

export const LaneSchema = z.object({
  id: IdSchema,
  kind: LaneKindSchema,
  /** Set for driving and turn lanes. */
  roadId: IdSchema.optional(),
  /** Set for connectors: the intersection the movement crosses. */
  nodeId: IdSchema.optional(),
  movement: MovementSchema.optional(),
  /** Lane centreline in travel order. */
  points: z.array(PointSchema).min(2),
  widthM: z.number().positive().max(10),
  speedLimitKmh: SpeedLimitKmhSchema,
  /** Lanes a vehicle may continue into from this lane's end. */
  successorIds: z.array(IdSchema),
});

export const SignalPhaseSchema = z.object({
  /**
   * Connector lanes that get green in this phase; every other connector at the
   * node is red. A connector green in this phase and the next stays green
   * across the change (an overlap, as with an advance green); only connectors
   * whose green ends show amber, then red for the all-red time.
   */
  greenLaneIds: z.array(IdSchema).min(1),
  greenS: z.number().positive(),
  amberS: z.number().nonnegative(),
  allRedS: z.number().nonnegative(),
});

export const SignalPlanSchema = z.object({
  offsetS: z.number().nonnegative(),
  phases: z.array(SignalPhaseSchema).min(2),
});

export const GraphNodeSchema = z.object({
  id: IdSchema,
  position: PointSchema,
  control: IntersectionControlSchema,
  /** Required when `control` is `signal`, and only then. */
  signalPlan: SignalPlanSchema.optional(),
  /**
   * Two-way stops (`stop`) only: the roads that keep going, as the map
   * resolved them (a road network's `priorityRoadIds`, or its default).
   * Traffic from every other road stops and waits for a gap.
   */
  priorityRoadIds: z.array(IdSchema).min(1).optional(),
});

/** A drive-thru at a zone's access point (decision 20). */
export const DriveThruSchema = z.object({
  /** Cars the queue holds off the road; more wait on the road and block a lane. */
  queueCars: z.number().int().min(1).max(20),
});

export const ZoneSchema = z.object({
  id: IdSchema,
  /**
   * The place's name, as imported or given by a level ("Elmvale General"),
   * for trip ends and responder bases (C14). Never blank. Omitted: the UI
   * names the zone by its street.
   */
  name: z.string().min(1).max(80).regex(/\S/, 'A name has a visible character').optional(),
  landUse: LandUseSchema,
  polygon: z.array(PointSchema).min(3),
  population: z.number().int().nonnegative(),
  jobs: z.number().int().nonnegative(),
  /** A drive-thru (M2), usually on a commercial zone. */
  driveThru: DriveThruSchema.optional(),
  /**
   * The rest of the city, past a street that leaves a real map (C16). Its
   * polygon is a small one around the street's end, where its trips come onto
   * the map and leave it. It takes part in every trip flow, whatever land
   * uses the flow names, with `population` and `jobs` as its sizes; `landUse`
   * then says nothing. It has no buildings and can't be tapped. Omitted: an
   * ordinary zone.
   */
  outside: z.boolean().optional(),
});

const LaneGraphShape = z.object({
  version: z.literal(1),
  bounds: BoundsSchema,
  nodes: z.array(GraphNodeSchema),
  roads: z.array(RoadSchema),
  lanes: z.array(LaneSchema),
  zones: z.array(ZoneSchema),
});

type LaneGraphShape = z.infer<typeof LaneGraphShape>;

/** Referential checks the shape alone can't express. Returns an empty list for a valid graph. */
export function findLaneGraphIssues(graph: LaneGraphShape): ContractIssue[] {
  const issues: ContractIssue[] = [];
  const nodes = indexById(graph.nodes, 'nodes', issues);
  const roads = indexById(graph.roads, 'roads', issues);
  const lanes = indexById(graph.lanes, 'lanes', issues);
  indexById(graph.zones, 'zones', issues);

  graph.roads.forEach((road, i) => {
    for (const key of ['fromNodeId', 'toNodeId'] as const) {
      if (!nodes.has(road[key])) {
        issues.push({ path: ['roads', i, key], message: `Unknown node "${road[key]}"` });
      }
    }
    road.laneIds.forEach((laneId, j) => {
      const lane = lanes.get(laneId);
      if (!lane) {
        issues.push({ path: ['roads', i, 'laneIds', j], message: `Unknown lane "${laneId}"` });
      } else if (lane.roadId !== road.id) {
        issues.push({
          path: ['roads', i, 'laneIds', j],
          message: `Lane "${laneId}" belongs to road "${lane.roadId ?? 'none'}"`,
        });
      }
    });
  });

  graph.lanes.forEach((lane, i) => {
    if (lane.kind === 'connector') {
      if (!lane.nodeId || !nodes.has(lane.nodeId)) {
        issues.push({ path: ['lanes', i, 'nodeId'], message: 'Connector needs a known nodeId' });
      }
    } else if (!lane.roadId || !roads.has(lane.roadId)) {
      issues.push({ path: ['lanes', i, 'roadId'], message: 'Road lane needs a known roadId' });
    }
    lane.successorIds.forEach((id, j) => {
      if (!lanes.has(id)) {
        issues.push({ path: ['lanes', i, 'successorIds', j], message: `Unknown lane "${id}"` });
      }
    });
  });

  graph.nodes.forEach((node, i) => {
    if (node.priorityRoadIds && node.control !== 'stop') {
      issues.push({
        path: ['nodes', i, 'priorityRoadIds'],
        message: 'Only two-way stop nodes have priorityRoadIds',
      });
    }
    const listed = new Set<string>();
    node.priorityRoadIds?.forEach((id, j) => {
      const road = roads.get(id);
      if (!road || (road.fromNodeId !== node.id && road.toNodeId !== node.id)) {
        issues.push({
          path: ['nodes', i, 'priorityRoadIds', j],
          message: `Road "${id}" doesn't meet node "${node.id}"`,
        });
      }
      if (listed.has(id)) {
        issues.push({
          path: ['nodes', i, 'priorityRoadIds', j],
          message: `"${id}" is listed twice`,
        });
      }
      listed.add(id);
    });
    if (node.control === 'signal' && !node.signalPlan) {
      issues.push({ path: ['nodes', i, 'signalPlan'], message: 'Signal node needs a signalPlan' });
    }
    if (node.control !== 'signal' && node.signalPlan) {
      issues.push({
        path: ['nodes', i, 'signalPlan'],
        message: 'Only signal nodes have a signalPlan',
      });
    }
    node.signalPlan?.phases.forEach((phase, p) => {
      phase.greenLaneIds.forEach((id, j) => {
        const lane = lanes.get(id);
        if (!lane || lane.kind !== 'connector' || lane.nodeId !== node.id) {
          issues.push({
            path: ['nodes', i, 'signalPlan', 'phases', p, 'greenLaneIds', j],
            message: `"${id}" is not a connector at node "${node.id}"`,
          });
        }
      });
    });
  });

  return issues;
}

/** The map format every source (generator, real-map import, editor) produces and the sim consumes. */
export const LaneGraphSchema = LaneGraphShape.superRefine((graph, ctx) => {
  for (const issue of findLaneGraphIssues(graph)) {
    ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message });
  }
});

export type RoadClass = z.infer<typeof RoadClassSchema>;
export type IntersectionControl = z.infer<typeof IntersectionControlSchema>;
export type LaneKind = z.infer<typeof LaneKindSchema>;
export type Movement = z.infer<typeof MovementSchema>;
export type LandUse = z.infer<typeof LandUseSchema>;
export type Road = z.infer<typeof RoadSchema>;
export type Lane = z.infer<typeof LaneSchema>;
export type SignalPhase = z.infer<typeof SignalPhaseSchema>;
export type SignalPlan = z.infer<typeof SignalPlanSchema>;
export type GraphNode = z.infer<typeof GraphNodeSchema>;
export type DriveThru = z.infer<typeof DriveThruSchema>;
export type Zone = z.infer<typeof ZoneSchema>;
export type LaneGraph = z.infer<typeof LaneGraphSchema>;
