import { describe, expect, it } from 'vitest';
import { PriceTableSchema, contractJsonSchemas, type PriceTable } from '../src/index';

/** Placeholder numbers; the real ones come in A14. */
function table(): PriceTable {
  return {
    id: 'ON-v1',
    version: '0.1.0',
    roadBedPerMetre: { local: 1, collector: 2, arterial: 3 },
    lanePerMetre: 10,
    controls: { stop: 100, all_way_stop: 200, signal: 300, roundabout: 400 },
    signalPlanChange: 50,
    refundShare: 0.5,
    notes: [{ item: 'lanePerMetre', note: 'Placeholder.', url: 'https://example.com/prices' }],
  };
}

describe('PriceTableSchema', () => {
  it('accepts a valid table, with or without notes', () => {
    const t = table();
    expect(PriceTableSchema.safeParse(t).success).toBe(true);
    delete t.notes;
    expect(PriceTableSchema.safeParse(t).success).toBe(true);
  });

  it('accepts free items and refund shares of 0 and 1', () => {
    for (const refundShare of [0, 1]) {
      const t = { ...table(), lanePerMetre: 0, refundShare };
      expect(PriceTableSchema.safeParse(t).success).toBe(true);
    }
  });

  it('rejects a negative price', () => {
    const t = table();
    t.controls.signal = -1;
    const result = PriceTableSchema.safeParse(t);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['controls', 'signal']);
    expect(PriceTableSchema.safeParse({ ...table(), signalPlanChange: -5 }).success).toBe(false);
  });

  it('rejects a missing road class', () => {
    const roadBedPerMetre: Partial<PriceTable['roadBedPerMetre']> = table().roadBedPerMetre;
    delete roadBedPerMetre.arterial;
    expect(PriceTableSchema.safeParse({ ...table(), roadBedPerMetre }).success).toBe(false);
  });

  it('rejects a missing control, and a price for none', () => {
    const controls: Partial<PriceTable['controls']> = table().controls;
    delete controls.roundabout;
    expect(PriceTableSchema.safeParse({ ...table(), controls }).success).toBe(false);
    const withNone = { ...table().controls, none: 0 };
    expect(PriceTableSchema.safeParse({ ...table(), controls: withNone }).success).toBe(false);
  });

  it('rejects a refund share above 1', () => {
    const result = PriceTableSchema.safeParse({ ...table(), refundShare: 1.2 });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['refundShare']);
  });

  it('rejects a bad id or version', () => {
    for (const id of ['on-v1', 'ON-1', 'ONT-v1', 'ON-v']) {
      expect(PriceTableSchema.safeParse({ ...table(), id }).success).toBe(false);
    }
    expect(PriceTableSchema.safeParse({ ...table(), version: '1.0' }).success).toBe(false);
  });
});

describe('PriceTable JSON Schema', () => {
  it('is exported and requires every class and control', () => {
    const schema = contractJsonSchemas().PriceTable as {
      type?: string;
      properties?: Record<string, { required?: string[] }>;
    };
    expect(schema.type).toBe('object');
    expect(schema.properties?.roadBedPerMetre?.required).toEqual([
      'local',
      'collector',
      'arterial',
    ]);
    expect(schema.properties?.controls?.required).toEqual([
      'stop',
      'all_way_stop',
      'signal',
      'roundabout',
    ]);
  });
});
