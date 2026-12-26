import { z } from 'zod';
import { IdSchema } from './common';
import { EditBatchSchema } from './edits';
import { PROTOCOL_VERSION } from './protocol-constants';
import { ScenarioSchema } from './scenario';

// Messages from the app (main thread) to the simulation worker. The worker's
// answers and events are in protocol-events.ts; plain constants (version, tick
// rate, frame layout) are in protocol-constants.ts.

export const SimSpeedSchema = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(4)]);
export type SimSpeed = z.infer<typeof SimSpeedSchema>;

export const LoadCommandSchema = z.object({
  type: z.literal('load'),
  protocol: z.literal(PROTOCOL_VERSION),
  scenario: ScenarioSchema,
});

export const SetSpeedCommandSchema = z.object({
  type: z.literal('setSpeed'),
  speed: SimSpeedSchema,
});

/** Restart the loaded scenario from tick 0 with the same seed. */
export const RewindCommandSchema = z.object({
  type: z.literal('rewind'),
});

/** Run a fixed number of ticks immediately, even while paused (tests and debugging). */
export const StepCommandSchema = z.object({
  type: z.literal('step'),
  ticks: z.number().int().min(1).max(6000),
});

/**
 * Chosen by the app for each edit, quote or inspect, so it can match the
 * worker's answer. It must be unique among requests still awaiting an answer;
 * the worker doesn't check.
 */
export const RequestIdSchema = z.string().min(1).max(64);

/**
 * Apply edits to the road network at the next tick boundary, in order and all
 * or nothing. The worker answers `mapChanged` or `editRejected`.
 *
 * Ordering: the worker handles commands in the order they arrive and answers
 * each `edit` or `quote` before handling the next command. An edit applies to
 * the network as every earlier edit left it, and a quote prices the network as
 * it stands when the quote is handled; so a quote sent before an edit can be
 * stale by the time that edit applies. Undo works by sending each
 * `mapChanged.inverse` back as a new edit, newest first.
 */
export const EditCommandSchema = z.object({
  type: z.literal('edit'),
  requestId: RequestIdSchema,
  edits: EditBatchSchema,
});

/** Ask what edits would cost without applying them. The worker answers `quoted` or `editRejected`. */
export const QuoteCommandSchema = z.object({
  type: z.literal('quote'),
  requestId: RequestIdSchema,
  edits: EditBatchSchema,
});

/** What to inspect: an agent by its frame `id`, a junction, or a parking lot. */
export const InspectTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('agent'), agentId: z.number().int().nonnegative() }),
  z.object({ kind: z.literal('node'), nodeId: IdSchema }),
  z.object({ kind: z.literal('lot'), lotId: IdSchema }),
]);

/**
 * Ask what an agent or a junction is doing now, for tap-for-details
 * (decision 23). The worker answers `inspected` before handling the next
 * command. The app asks again about once a second while its panel is open;
 * frames never carry these details.
 */
export const InspectCommandSchema = z.object({
  type: z.literal('inspect'),
  requestId: RequestIdSchema,
  target: InspectTargetSchema,
});

export const ToWorkerMessageSchema = z.discriminatedUnion('type', [
  LoadCommandSchema,
  SetSpeedCommandSchema,
  RewindCommandSchema,
  StepCommandSchema,
  EditCommandSchema,
  QuoteCommandSchema,
  InspectCommandSchema,
]);

export type LoadCommand = z.infer<typeof LoadCommandSchema>;
export type SetSpeedCommand = z.infer<typeof SetSpeedCommandSchema>;
export type RewindCommand = z.infer<typeof RewindCommandSchema>;
export type StepCommand = z.infer<typeof StepCommandSchema>;
export type EditCommand = z.infer<typeof EditCommandSchema>;
export type QuoteCommand = z.infer<typeof QuoteCommandSchema>;
export type InspectTarget = z.infer<typeof InspectTargetSchema>;
export type InspectCommand = z.infer<typeof InspectCommandSchema>;
export type ToWorkerMessage = z.infer<typeof ToWorkerMessageSchema>;
