import type {
  IntersectionControl,
  NetworkLane,
  NetworkNode,
  NetworkRoad,
  NetworkSignalPlan,
  PriceTable,
  RoadClass,
} from '@gridlock/contracts';
import { dedupe, polylineLength } from '@gridlock/geometry';
// Named imports only, so the table's notes stay out of the worker bundle.
import {
  controls,
  id,
  lanePerMetre,
  refundShare,
  roadBedPerMetre,
  signalPlanChange,
  version,
} from '../../../content/prices/ON-v1.json';

// What edits cost, by the rules in packages/contracts/src/prices.ts (C5).
// Amounts are Canadian dollars; edits are priced one at a time against the
// network as the earlier edits in a batch left it.

/**
 * The version of how a batch's money is worked out, apart from the table's
 * figures: the pricing rules in this file and the ledger's exact undo and
 * redo (`Ledger` in run-status.ts). Raise it whenever the same batches, on the
 * same network with the same table, would now cost a different amount, or
 * an undo or redo would be recognised differently: a level's saved edits are
 * played again for their money (apps/web's level save), and edits saved
 * under another version are not replayed.
 */
export const PRICING_VERSION = 1;

/** The ON-v1 table the worker prices edits with (A14 draft; the maintainer tunes it). */
export const ON_V1_PRICES: PriceTable = {
  id,
  version,
  roadBedPerMetre,
  lanePerMetre,
  controls,
  signalPlanChange,
  refundShare,
};

/** A road's length from node to node through its bend points, in metres. */
export function roadLength(road: NetworkRoad, nodes: ReadonlyMap<string, NetworkNode>): number {
  const from = nodes.get(road.fromNodeId)!.position;
  const to = nodes.get(road.toNodeId)!.position;
  return polylineLength(dedupe([from, ...(road.via ?? []), to]));
}

const fullLanes = (lanes: readonly NetworkLane[]): number =>
  lanes.filter((lane) => lane.bayLengthM === undefined).length;

/** Lane-metres of a road: full lanes along its length, bays for their own length. */
export function laneMetres(road: NetworkRoad, lengthM: number): number {
  const bays = [...road.forward, ...road.backward].reduce(
    (sum, lane) => sum + (lane.bayLengthM ?? 0),
    0,
  );
  return (fullLanes(road.forward) + fullLanes(road.backward)) * lengthM + bays;
}

/** Building the road now: its bed plus every lane. */
export function roadPrice(road: NetworkRoad, lengthM: number, table: PriceTable): number {
  return (
    lengthM * table.roadBedPerMetre[road.class] + laneMetres(road, lengthM) * table.lanePerMetre
  );
}

/** Per metre of length change: the bed and the full-length lanes (bays keep their length). */
export function pricePerMetreOfLength(road: NetworkRoad, table: PriceTable): number {
  return (
    table.roadBedPerMetre[road.class] +
    (fullLanes(road.forward) + fullLanes(road.backward)) * table.lanePerMetre
  );
}

export const bedPerMetre = (roadClass: RoadClass, table: PriceTable): number =>
  table.roadBedPerMetre[roadClass];

export const controlPrice = (control: IntersectionControl, table: PriceTable): number =>
  control === 'none' ? 0 : table.controls[control];

/** A change in value: more is paid in full, less refunds the table's share. */
export const priceOfChange = (delta: number, table: PriceTable): number =>
  delta > 0 ? delta : delta * table.refundShare;

/** A batch total, to the nearest dollar with halves away from zero. */
export const roundDollars = (amount: number): number =>
  Math.sign(amount) * Math.round(Math.abs(amount));

/** Whether two signal plans time the same movements the same way. */
export function samePlan(a?: NetworkSignalPlan, b?: NetworkSignalPlan): boolean {
  if (!a || !b) return a === b;
  return (
    a.offsetS === b.offsetS &&
    a.phases.length === b.phases.length &&
    a.phases.every((phase, p) => {
      const other = b.phases[p]!;
      return (
        phase.greenS === other.greenS &&
        phase.amberS === other.amberS &&
        phase.allRedS === other.allRedS &&
        phase.green.length === other.green.length &&
        phase.green.every(
          (green, g) =>
            green.fromRoadId === other.green[g]!.fromRoadId &&
            green.movements.join() === other.green[g]!.movements.join(),
        )
      );
    })
  );
}
