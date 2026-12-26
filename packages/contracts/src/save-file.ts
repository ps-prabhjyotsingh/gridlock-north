import { z } from 'zod';
import { LaneGraphSchema } from './lane-graph';
import { RoadNetworkSchema } from './network';
import { ScenarioSchema } from './scenario';

/** A saved game, on the device or in the cloud. */
export const SaveFileSchema = z.object({
  version: z.literal(1),
  savedAt: z.iso.datetime(),
  scenario: ScenarioSchema,
  /** The player's edited map; it replaces the scenario's map when the save loads. */
  laneGraph: LaneGraphSchema,
  /**
   * The player's edited road network (M1). When present, the save loads from
   * it and `laneGraph` is the lane graph derived from it.
   */
  network: RoadNetworkSchema.optional(),
  moneySpent: z.number().nonnegative(),
});

export type SaveFile = z.infer<typeof SaveFileSchema>;
