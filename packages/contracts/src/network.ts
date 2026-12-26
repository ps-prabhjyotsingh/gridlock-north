import { z } from 'zod';
import { BoundsSchema, IdSchema, PointSchema } from './common';
import {
  MidblockCrossingSchema,
  ParkingLotSchema,
  RoadEndSchema,
  SpeedZoneSchema,
} from './features';
import { indexById, type ContractIssue } from './issues';
import {
  IntersectionControlSchema,
  RoadClassSchema,
  SpeedLimitKmhSchema,
  ZoneSchema,
} from './lane-graph';

// The road network is the editable source of a map: what the player draws and
// what save files keep. The sim worker owns it, applies edits to it and derives
// the lane graph from it with `packages/geometry`.

/** A movement a lane allows at the end of its road. */
export const LaneArrowSchema = z.enum(['left', 'through', 'right']);

export const NetworkLaneSchema = z.object({
  /**
   * Movements allowed from this lane at the road's end. Omitted means the
   * default for its position: a single lane allows everything; otherwise the
   * leftmost lane also turns left and the rightmost also turns right.
   */
  arrows: z.array(LaneArrowSchema).min(1).max(3).optional(),
  /**
   * Makes the lane a turn bay that exists only for this many metres before
   * the road's end. Only the leftmost or rightmost of two or more lanes can be
   * one.
   */
  bayLengthM: z.number().positive().max(300).optional(),
});

export const NetworkRoadSchema = z.object({
  id: IdSchema,
  class: RoadClassSchema,
  speedLimitKmh: SpeedLimitKmhSchema,
  fromNodeId: IdSchema,
  toNodeId: IdSchema,
  /** Bend points between the two nodes; the nodes' positions are the road's ends. */
  via: z.array(PointSchema).max(64).optional(),
  laneWidthM: z.number().min(2.5).max(5),
  /** Lanes running from `fromNodeId` to `toNodeId`, listed from the left. */
  forward: z.array(NetworkLaneSchema).min(1).max(6),
  /** Lanes running the other way, listed from the left; empty on a one-way road. */
  backward: z.array(NetworkLaneSchema).max(6),
  /** The street's name, as imported or given by a level; omitted on drawn roads. */
  name: z.string().min(1).max(80).optional(),
  /** Trucks may not use this road except to reach a stop on it (decision 12). */
  truckBan: z.boolean().optional(),
  /**
   * No curb parking on either side. Otherwise local and collector roads have
   * curb spots on both sides that don't use a travel lane (decision 14);
   * arterials have none.
   */
  noParking: z.boolean().optional(),
  /** Rules and a crossing where the backward lanes arrive at `fromNodeId`. */
  fromEnd: RoadEndSchema.optional(),
  /** Rules and a crossing where the forward lanes arrive at `toNodeId`. */
  toEnd: RoadEndSchema.optional(),
  /** Crossings between the junctions. */
  midblockCrossings: z.array(MidblockCrossingSchema).max(8).optional(),
});

/** Movements from one road that get green in a phase. */
export const SignalGreenSchema = z.object({
  fromRoadId: IdSchema,
  movements: z.array(LaneArrowSchema).min(1).max(3),
});

export const NetworkSignalPhaseSchema = z.object({
  /** Everything not listed is red in this phase. */
  green: z.array(SignalGreenSchema).min(1),
  greenS: z.number().positive(),
  amberS: z.number().nonnegative(),
  allRedS: z.number().nonnegative(),
});

export const NetworkSignalPlanSchema = z.object({
  offsetS: z.number().nonnegative(),
  phases: z.array(NetworkSignalPhaseSchema).min(2),
});

export const NetworkNodeSchema = z.object({
  id: IdSchema,
  position: PointSchema,
  control: IntersectionControlSchema,
  /**
   * Two-way stops (`stop`) only: the roads that keep going. Omitted means the
   * roads of the highest class at the node.
   */
  priorityRoadIds: z.array(IdSchema).min(1).max(2).optional(),
  /** Signals only. Omitted means the worker builds a balanced plan. */
  signalPlan: NetworkSignalPlanSchema.optional(),
  /**
   * Roundabouts only: radius of the circulating lane's centreline, in metres.
   * Omitted means a radius sized to the roads that meet there.
   */
  roundaboutRadiusM: z.number().min(8).max(40).optional(),
  /**
   * "Walkers first": turning drivers wait until every crosswalk they cross
   * here is empty, not just their own path through it. Kept when the
   * control changes.
   */
  walkersFirst: z.boolean().optional(),
});

const RoadNetworkShape = z.object({
  version: z.literal(1),
  bounds: BoundsSchema,
  nodes: z.array(NetworkNodeSchema),
  roads: z.array(NetworkRoadSchema),
  zones: z.array(ZoneSchema),
  /** Omitted: none. */
  speedZones: z.array(SpeedZoneSchema).optional(),
  /** Omitted: none. */
  parkingLots: z.array(ParkingLotSchema).optional(),
});

type RoadNetworkShape = z.infer<typeof RoadNetworkShape>;

function polylineLength(points: readonly (readonly [number, number])[]): number {
  let length = 0;
  for (let k = 1; k < points.length; k++) {
    const dx = points[k]![0] - points[k - 1]![0];
    const dy = points[k]![1] - points[k - 1]![1];
    length += Math.sqrt(dx * dx + dy * dy);
  }
  return length;
}

/** Referential checks the shape alone can't express. Returns an empty list for a valid network. */
export function findRoadNetworkIssues(network: RoadNetworkShape): ContractIssue[] {
  const issues: ContractIssue[] = [];
  const nodes = indexById(network.nodes, 'nodes', issues);
  const roads = indexById(network.roads, 'roads', issues);
  const zones = indexById(network.zones, 'zones', issues);
  indexById(network.speedZones ?? [], 'speedZones', issues);
  indexById(network.parkingLots ?? [], 'parkingLots', issues);
  const roadsAt = new Map<string, Set<string>>();
  /** Whether any of the road's lanes run into `nodeId`. */
  const arrivesAt = (road: NetworkRoad, nodeId: string): boolean =>
    road.toNodeId === nodeId || (road.fromNodeId === nodeId && road.backward.length > 0);

  network.roads.forEach((road, i) => {
    for (const key of ['fromNodeId', 'toNodeId'] as const) {
      const nodeId = road[key];
      if (!nodes.has(nodeId)) {
        issues.push({ path: ['roads', i, key], message: `Unknown node "${nodeId}"` });
      } else {
        roadsAt.set(nodeId, (roadsAt.get(nodeId) ?? new Set()).add(road.id));
      }
    }
    if (road.fromNodeId === road.toNodeId) {
      issues.push({
        path: ['roads', i, 'toNodeId'],
        message: 'A road must join two different nodes',
      });
    }
    for (const side of ['forward', 'backward'] as const) {
      const lanes = road[side];
      lanes.forEach((lane, j) => {
        const edge = j === 0 || j === lanes.length - 1;
        if (lane.bayLengthM !== undefined && (lanes.length < 2 || !edge)) {
          issues.push({
            path: ['roads', i, side, j, 'bayLengthM'],
            message: 'Only the leftmost or rightmost of two or more lanes can be a turn bay',
          });
        }
        if (lane.arrows && new Set(lane.arrows).size !== lane.arrows.length) {
          issues.push({ path: ['roads', i, side, j, 'arrows'], message: 'Repeated arrow' });
        }
      });
      if (lanes.length > 0 && lanes.every((lane) => lane.bayLengthM !== undefined)) {
        issues.push({
          path: ['roads', i, side],
          message: 'At least one lane must run the full length of the road',
        });
      }
    }
    if (road.backward.length === 0) {
      for (const rule of ['noRightOnRed', 'noLeftTurn'] as const) {
        if (road.fromEnd?.[rule]) {
          issues.push({
            path: ['roads', i, 'fromEnd', rule],
            message: `No lanes of one-way road "${road.id}" arrive at its from node`,
          });
        }
      }
    }
    for (const [end, nodeId] of [
      ['fromEnd', road.fromNodeId],
      ['toEnd', road.toNodeId],
    ] as const) {
      const control = nodes.get(nodeId)?.control;
      if (road[end]?.noRightOnRed && control !== undefined && control !== 'signal') {
        issues.push({
          path: ['roads', i, end, 'noRightOnRed'],
          message: `Only signal nodes have noRightOnRed, and node "${nodeId}" has none`,
        });
      }
    }
    const from = nodes.get(road.fromNodeId);
    const to = nodes.get(road.toNodeId);
    if (from && to && road.midblockCrossings) {
      const length = polylineLength([from.position, ...(road.via ?? []), to.position]);
      const seen = new Set<number>();
      road.midblockCrossings.forEach((crossing, j) => {
        const path = ['roads', i, 'midblockCrossings', j, 'distanceM'];
        if (crossing.distanceM >= length) {
          issues.push({ path, message: `Crossing past the end of road "${road.id}"` });
        }
        if (seen.has(crossing.distanceM)) {
          issues.push({ path, message: `Two crossings in one place on road "${road.id}"` });
        }
        seen.add(crossing.distanceM);
      });
    }
  });

  network.parkingLots?.forEach((lot, i) => {
    if (lot.zoneId !== undefined && !zones.has(lot.zoneId)) {
      issues.push({ path: ['parkingLots', i, 'zoneId'], message: `Unknown zone "${lot.zoneId}"` });
    }
    if (lot.entranceRoadId !== undefined && !roads.has(lot.entranceRoadId)) {
      issues.push({
        path: ['parkingLots', i, 'entranceRoadId'],
        message: `Unknown road "${lot.entranceRoadId}"`,
      });
    }
  });

  network.nodes.forEach((node, i) => {
    const meeting = roadsAt.get(node.id) ?? new Set<string>();
    const onlyFor = (field: string, label: string): void => {
      issues.push({ path: ['nodes', i, field], message: `Only ${label} nodes have ${field}` });
    };
    if (node.priorityRoadIds && node.control !== 'stop') onlyFor('priorityRoadIds', 'two-way stop');
    node.priorityRoadIds?.forEach((id, j) => {
      if (!meeting.has(id)) {
        issues.push({
          path: ['nodes', i, 'priorityRoadIds', j],
          message: `Road "${id}" doesn't meet node "${node.id}"`,
        });
      }
    });
    if (node.signalPlan && node.control !== 'signal') onlyFor('signalPlan', 'signal');
    node.signalPlan?.phases.forEach((phase, p) => {
      const listed = new Set<string>();
      phase.green.forEach((green, k) => {
        const path = ['nodes', i, 'signalPlan', 'phases', p, 'green', k];
        const road = roads.get(green.fromRoadId);
        if (!meeting.has(green.fromRoadId)) {
          issues.push({
            path: [...path, 'fromRoadId'],
            message: `Road "${green.fromRoadId}" doesn't meet node "${node.id}"`,
          });
        } else if (road && !arrivesAt(road, node.id)) {
          issues.push({
            path: [...path, 'fromRoadId'],
            message: `No lanes of road "${green.fromRoadId}" arrive at node "${node.id}"`,
          });
        }
        if (listed.has(green.fromRoadId)) {
          issues.push({
            path: [...path, 'fromRoadId'],
            message: `Road "${green.fromRoadId}" is listed twice in one phase`,
          });
        }
        listed.add(green.fromRoadId);
        if (new Set(green.movements).size !== green.movements.length) {
          issues.push({ path: [...path, 'movements'], message: 'Repeated movement' });
        }
      });
    });
    if (node.roundaboutRadiusM !== undefined && node.control !== 'roundabout') {
      onlyFor('roundaboutRadiusM', 'roundabout');
    }
  });

  return issues;
}

/** The editable source of a map. The worker derives the lane graph from it. */
export const RoadNetworkSchema = RoadNetworkShape.superRefine((network, ctx) => {
  for (const issue of findRoadNetworkIssues(network)) {
    ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message });
  }
});

export type LaneArrow = z.infer<typeof LaneArrowSchema>;
export type NetworkLane = z.infer<typeof NetworkLaneSchema>;
export type NetworkRoad = z.infer<typeof NetworkRoadSchema>;
export type SignalGreen = z.infer<typeof SignalGreenSchema>;
export type NetworkSignalPhase = z.infer<typeof NetworkSignalPhaseSchema>;
export type NetworkSignalPlan = z.infer<typeof NetworkSignalPlanSchema>;
export type NetworkNode = z.infer<typeof NetworkNodeSchema>;
export type RoadNetwork = z.infer<typeof RoadNetworkSchema>;
