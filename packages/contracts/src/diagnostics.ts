import { z } from 'zod';
import { IdSchema } from './common';

// Junction diagnostics (C12, M2): what the Street Level design's corner card,
// hint pins and result chip need from the sim. Like the other worker → app
// messages, the worker only builds these, so their schemas stay out of its
// bundle (see protocol-events.ts).

/**
 * Why traffic is stuck at a junction, when the sim can name one cause for
 * certain. Anything it can't pin on one of these has no cause, and the UI
 * says "Busy corner". The UI shows the translation `corner.cause.<key>` with
 * the cause's fields as parameters: `leftTurnStarved` is the key
 * `left_turn_starved`, `spillback` is `spillback` and `longRed` is `long_red`.
 */
export const JunctionCauseSchema = z.discriminatedUnion('kind', [
  /**
   * Left-turners arriving on `roadId` find no gap in oncoming traffic, and
   * their queue has filled the turn lane and blocks the lane beside it.
   */
  z.object({ kind: z.literal('leftTurnStarved'), roadId: IdSchema }),
  /**
   * The queue from the junction `fromNodeId` reaches back into this one, so
   * cars here have no room to clear it.
   */
  z.object({ kind: z.literal('spillback'), fromNodeId: IdSchema }),
  /**
   * Traffic arriving on `roadId` waits `waitS` sim seconds for its green,
   * much longer than the traffic on it needs. Signals only.
   */
  z.object({ kind: z.literal('longRed'), roadId: IdSchema, waitS: z.number().positive() }),
]);

/** A junction the sim flags for a hint pin on the map. */
export const HintPinSchema = z.object({
  nodeId: IdSchema,
  /** Absent: a busy corner with no single cause the sim can name. */
  cause: JunctionCauseSchema.optional(),
});

/** At most this many hint pins show at once. */
export const MAX_HINT_PINS = 3;

function uniqueNodes(
  entries: readonly { nodeId: string }[],
  field: string,
  ctx: z.RefinementCtx,
): void {
  const seen = new Set<string>();
  entries.forEach((entry, i) => {
    if (seen.has(entry.nodeId)) {
      ctx.addIssue({
        code: 'custom',
        path: [field, i, 'nodeId'],
        message: 'A junction is listed once',
      });
    }
    seen.add(entry.nodeId);
  });
}

/**
 * The junctions the sim flags now, worst first. Sent whenever the list
 * changes, including when it empties; after every `ready` the list is empty
 * until the first `hints` arrives. A pin's cause is the same one an `inspect`
 * of that junction returns at that tick.
 */
export const HintsEventSchema = z
  .object({
    type: z.literal('hints'),
    tick: z.number().int().nonnegative(),
    pins: z.array(HintPinSchema).max(MAX_HINT_PINS),
  })
  .superRefine((event, ctx) => uniqueNodes(event.pins, 'pins', ctx));

/**
 * Which run a figure belongs to, so the app can set a replay beside the run
 * before it. Two runs with the same key had the same traffic demand and the
 * same map at every tick so far, and so the same results.
 */
export const RunKeySchema = z.object({
  /** The scenario's seed. */
  seed: z.number().int().min(0).max(0xffffffff),
  /**
   * A hash of the map the run started on and of every edit applied since,
   * each with the tick it applied at. It changes with each edit, so a key
   * names a stretch of a run on one layout; a rewind with no new edits gives
   * the same keys again.
   */
  editsHash: z.string().min(1).max(64),
});

/** The trips that left one junction during one game minute. */
export const JunctionDelaySchema = z
  .object({
    nodeId: IdSchema,
    /**
     * Vehicles on a trip (cars, vans and trucks; in a fixed fleet, every car)
     * that left the junction during the minute.
     */
    trips: z.number().int().min(1),
    /**
     * The sim seconds those trips spent on the road leading to the junction
     * and crossing it, added up: from joining the road (or setting off on
     * it) to leaving the junction. The result chip shows `throughS ÷ trips`.
     * Above zero: every trip takes some time.
     */
    throughS: z.number().positive(),
    /**
     * The part of `throughS` beyond what the same drive takes at the speed
     * limit with no stops, added up; never negative for a trip.
     */
    delayS: z.number().nonnegative(),
  })
  .refine((entry) => entry.delayS <= entry.throughS, {
    message: 'Delay is part of the time through',
    path: ['delayS'],
  });

/**
 * Per-junction trip delay for one game minute, for the result chip. Sent
 * once for every whole minute of the game clock after the scenario's start
 * time, in order, even when no trip left a junction. The app adds minutes up
 * over the window it compares (always the same clock window of two runs with
 * the same seed) and keeps a finished run's figures under their run keys.
 */
export const JunctionDelaysEventSchema = z
  .object({
    type: z.literal('junctionDelays'),
    /** The tick the minute ended at. */
    tick: z.number().int().nonnegative(),
    run: RunKeySchema,
    /**
     * Which minute: 0 covers the first 60 s of the game clock from
     * `scenario.startTimeS`, 1 the next, and so on.
     */
    minute: z.number().int().nonnegative(),
    /**
     * One entry per junction that at least one trip left. Dead ends and plain
     * bends are left out.
     */
    junctions: z.array(JunctionDelaySchema),
  })
  .superRefine((event, ctx) => uniqueNodes(event.junctions, 'junctions', ctx));

export type JunctionCause = z.infer<typeof JunctionCauseSchema>;
export type HintPin = z.infer<typeof HintPinSchema>;
export type HintsEvent = z.infer<typeof HintsEventSchema>;
export type RunKey = z.infer<typeof RunKeySchema>;
export type JunctionDelay = z.infer<typeof JunctionDelaySchema>;
export type JunctionDelaysEvent = z.infer<typeof JunctionDelaysEventSchema>;
