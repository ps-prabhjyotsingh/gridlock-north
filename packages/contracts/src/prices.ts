import { z } from 'zod';
import { CrossingKindSchema } from './features';
import { IntersectionControlSchema, RoadClassSchema } from './lane-graph';

// What edits cost (C5). Amounts are Canadian dollars. The worker prices every
// `edit` and `quote` from one table; in M1 that is ON-v1, bundled with the
// worker, and no scenario field picks a table yet.
//
// - A road is its bed plus its lanes. The bed costs its class's price per metre;
//   every lane costs `lanePerMetre` (a turn bay for its bay length only), so a
//   one-way road costs less than a two-way one. Length is the centreline from
//   node to node through the bend points.
// - Removing anything refunds `refundShare` of what it would cost to build now.
// - setControl costs the new control's price minus the refund share of the old
//   one's (`none` is free). On a node that stays a signal, a new signal plan
//   costs `signalPlanChange`; other settings on an unchanged control are free.
// - Nodes are free but their controls are not: adding a node pays for its
//   control and removing one refunds it.
// - setLanes is priced by the change in lane-metres: more pay `lanePerMetre`,
//   fewer refund the share. Changing only arrows is free.
// - updateRoad: a new class pays its bed price for the road's length and refunds
//   the share of the old one. Speed limit and lane width are free.
// - reshapeRoad and moveNode are priced by the change in each road's length,
//   for its bed and full-length lanes: longer pays, shorter refunds the share.
// - reverseRoad is free.
// - M2's tools (C9), each free while its price is missing from the table:
//   - Rules are signs: turning on a truck ban, no parking, no right on red, no
//     left turn or walkers first costs `ruleSign`; turning one off refunds the
//     share. A road's rules and crossings are part of what removing it refunds.
//   - A crossing costs its kind's price from `crossings`. Changing a crossing's
//     kind costs the new kind's price minus the refund share of the old one's,
//     as setControl does.
//   - A speed zone costs `speedZone`, or `schoolZone` when it applies at school
//     times only (flashing beacons). Updating one that changes between the two
//     costs the difference, as a changed crossing; a new shape or limit is free.
// - A batch costs the sum of its edits, each priced against the network as the
//   earlier edits left it, and the total is rounded to the nearest dollar with
//   halves away from zero, so a refund rounds like a charge of the same size
//   (−$12.50 → −$13; JavaScript's `Math.round` alone would give −$12).
//   A negative total is a refund.
// - Undo and redo are exact (C15): undoing a batch gives back, or charges
//   again, exactly what it cost, not the refund share. Commands carry no
//   "this is an undo" mark, so the worker recognises one by its edits. It
//   keeps two stacks, `done` and `undone`, both empty after a `load` and kept
//   through a `rewind`. For each `edit` (and each `quote`, which changes
//   neither stack):
//   1. If the batch equals the `inverse` of the batch on top of `done`, it is
//      an undo: it costs minus what that batch cost, and that batch moves to
//      the top of `undone`.
//   2. Otherwise, if it equals the batch on top of `undone`, it is a redo: it
//      costs what that batch cost, and the batch moves back to the top of
//      `done` (with the inverse just answered).
//   3. Otherwise it costs the table's price; `undone` is emptied, and the
//      batch goes on top of `done` with its inverse.
//   Two batches are equal when their edit lists are deeply equal, whatever
//   order an object's keys come in. A refused batch changes nothing. `done`
//   holds at least the last 500 batches; older ones can no longer be undone
//   exactly and refund the share.

/** An amount in Canadian dollars. */
const DollarsSchema = z.number().nonnegative();

/** Controls that cost something to install; `none` is free. */
export const PricedControlSchema = IntersectionControlSchema.exclude(['none']);

/** A jurisdiction's construction prices as data, versioned like a rules pack. */
export const PriceTableSchema = z.object({
  /** For example `ON-v1`. */
  id: z.string().regex(/^[A-Z]{2}-v\d+$/),
  /** Semver of the table's data, for example `1.0.0`. */
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  /** The road bed without lanes, per metre of road, for every class. */
  roadBedPerMetre: z.record(RoadClassSchema, DollarsSchema),
  /** One lane, per metre, whatever the road's class. */
  lanePerMetre: DollarsSchema,
  /** Installing each control at a node. */
  controls: z.record(PricedControlSchema, DollarsSchema),
  /** A new signal plan on a node that stays a signal. */
  signalPlanChange: DollarsSchema,
  /** The share of the build price refunded when something is removed, from 0 to 1. */
  refundShare: z.number().min(0).max(1),
  /** One rule sign (truck ban, no parking, no right on red, no left turn, walkers first). */
  ruleSign: DollarsSchema.optional(),
  /** Each kind of crossing, whether at a junction or midblock. */
  crossings: z.record(CrossingKindSchema, DollarsSchema).optional(),
  /** A speed zone, or one with only the community safety label. */
  speedZone: DollarsSchema.optional(),
  /** A school zone, with its flashing beacons. */
  schoolZone: DollarsSchema.optional(),
  /** How each number was chosen, for tuning. */
  notes: z
    .array(
      z.object({
        /** The field the note explains, for example `roadBedPerMetre.arterial`. */
        item: z.string().min(1),
        note: z.string().min(1),
        url: z.url().optional(),
      }),
    )
    .optional(),
});

export type PricedControl = z.infer<typeof PricedControlSchema>;
export type PriceTable = z.infer<typeof PriceTableSchema>;
