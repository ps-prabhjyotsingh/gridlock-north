import { z } from 'zod';

/** Draft for M3: the anonymous play events the API accepts. */
export const AnalyticsEventNameSchema = z.enum([
  'app_opened',
  'controls_level_chosen',
  'level_started',
  'level_finished',
  'run_failed',
  'tool_opened',
  'feedback_sent',
  'sign_in_completed',
]);

export const AnalyticsEventSchema = z.object({
  name: AnalyticsEventNameSchema,
  at: z.iso.datetime(),
  /** Random id per install; never an email address or account id. */
  installId: z.uuid(),
  props: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
});

export type AnalyticsEventName = z.infer<typeof AnalyticsEventNameSchema>;
export type AnalyticsEvent = z.infer<typeof AnalyticsEventSchema>;
