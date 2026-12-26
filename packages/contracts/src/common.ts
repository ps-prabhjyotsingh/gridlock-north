import { z } from 'zod';

/**
 * Version of the shared contracts. Adding an optional field is a v1 change;
 * removing or renaming anything needs v2 and a migration.
 */
export const CONTRACTS_VERSION = 1;

/** Stable string id. The sim maps ids to array indices internally. */
export const IdSchema = z.string().min(1).max(64);

/** A point in world metres: [x east, y south], origin at the map's top-left corner. */
export const PointSchema = z.tuple([z.number(), z.number()]);
export type Point = z.infer<typeof PointSchema>;

export const BoundsSchema = z.object({
  minX: z.number(),
  minY: z.number(),
  maxX: z.number(),
  maxY: z.number(),
});
export type Bounds = z.infer<typeof BoundsSchema>;
