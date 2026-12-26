import { PriceTableSchema, type PriceTable } from '@gridlock/contracts';
import { describe, expect, it } from 'vitest';
import onV1 from '../../../content/prices/ON-v1.json';

// The draft ON-v1 price table (A14), which the worker will price edits from. These checks keep
// it valid and its numbers in sensible proportion while the maintainer tunes it.

function table(): PriceTable {
  return PriceTableSchema.parse(onV1);
}

describe('ON-v1 price table', () => {
  it('parses with PriceTableSchema', () => {
    const result = PriceTableSchema.safeParse(onV1);
    expect(result.error?.issues ?? []).toEqual([]);
    expect(result.success).toBe(true);
    expect(table().id).toBe('ON-v1');
  });

  it('prices road beds by class: arterial ≥ collector ≥ local', () => {
    const { local, collector, arterial } = table().roadBedPerMetre;
    expect(collector).toBeGreaterThanOrEqual(local);
    expect(arterial).toBeGreaterThanOrEqual(collector);
  });

  it('orders the controls: stop < all-way stop < signal < roundabout', () => {
    const { stop, all_way_stop, signal, roundabout } = table().controls;
    expect(all_way_stop).toBeGreaterThan(stop);
    expect(signal).toBeGreaterThan(all_way_stop);
    expect(roundabout).toBeGreaterThan(signal);
  });

  it('refunds a share between 0 and 1', () => {
    const { refundShare } = table();
    expect(refundShare).toBeGreaterThanOrEqual(0);
    expect(refundShare).toBeLessThanOrEqual(1);
  });

  it('prices a small-town fix at hundreds of thousands to a few million dollars', () => {
    const t = table();
    const newCollector = 300 * (t.roadBedPerMetre.collector + 2 * t.lanePerMetre);
    for (const cost of [t.controls.signal, newCollector]) {
      expect(cost).toBeGreaterThanOrEqual(100_000);
      expect(cost).toBeLessThanOrEqual(5_000_000);
    }
  });

  it('explains every number in one note', () => {
    const t = table();
    const fields = [
      ...Object.keys(t.roadBedPerMetre).map((roadClass) => `roadBedPerMetre.${roadClass}`),
      'lanePerMetre',
      ...Object.keys(t.controls).map((control) => `controls.${control}`),
      'signalPlanChange',
      'refundShare',
    ];
    const items = (t.notes ?? []).map((n) => n.item);
    expect([...items].sort()).toEqual([...fields].sort());
  });
});
