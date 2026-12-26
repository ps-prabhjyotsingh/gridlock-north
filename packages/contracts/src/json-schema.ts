import { z } from 'zod';
import { AnalyticsEventSchema } from './analytics';
import { LaneGraphSchema } from './lane-graph';
import { RoadNetworkSchema } from './network';
import { PriceTableSchema } from './prices';
import { ToWorkerMessageSchema } from './protocol';
import { FromWorkerMessageSchema } from './protocol-events';
import { RealMapSchema } from './real-map';
import { RulesPackSchema } from './rules-pack';
import { SaveFileSchema } from './save-file';
import { ScenarioSchema } from './scenario';

/**
 * JSON Schema for every top-level contract, for tools outside TypeScript.
 * Cross-reference checks (such as "every successor lane exists") are not
 * expressible in JSON Schema; run the Zod schemas for full validation.
 */
export function contractJsonSchemas(): Record<string, unknown> {
  const options = { unrepresentable: 'any' } as const;
  return {
    LaneGraph: z.toJSONSchema(LaneGraphSchema, options),
    RoadNetwork: z.toJSONSchema(RoadNetworkSchema, options),
    RealMap: z.toJSONSchema(RealMapSchema, options),
    RulesPack: z.toJSONSchema(RulesPackSchema, options),
    PriceTable: z.toJSONSchema(PriceTableSchema, options),
    Scenario: z.toJSONSchema(ScenarioSchema, options),
    SaveFile: z.toJSONSchema(SaveFileSchema, options),
    ToWorkerMessage: z.toJSONSchema(ToWorkerMessageSchema, options),
    FromWorkerMessage: z.toJSONSchema(FromWorkerMessageSchema, options),
    AnalyticsEvent: z.toJSONSchema(AnalyticsEventSchema, options),
  };
}
