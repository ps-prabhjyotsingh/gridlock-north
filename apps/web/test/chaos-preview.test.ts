import { expect, it } from 'vitest';
import { levelScenario } from '../src/sim-client';

it('opts the demo town and blank lot into chaos only for a valid share', () => {
  for (const map of [undefined, 'blank'] as const) {
    for (const share of [0, 0.1, 0.5]) {
      expect(levelScenario(false, false, map, `?chaos=${share}`).chaos).toEqual({ share });
    }
    for (const search of [
      '',
      '?chaos',
      '?chaos=',
      '?chaos=abc',
      '?chaos=-0.1',
      '?chaos=0.51',
      '?chaos=Infinity',
      '?chaos=%20',
    ]) {
      expect(levelScenario(false, false, map, search)).toEqual(levelScenario(false, false, map));
    }
  }
});
it('opts the demo town and blank lot into busyness only for a valid value', () => {
  for (const map of [undefined, 'blank'] as const) {
    const defaultBusyness = map === 'blank' ? 5 : 3;
    for (const busyness of [1, 5, 10]) {
      expect(levelScenario(false, false, map, `?busyness=${busyness}`).demand).toMatchObject({
        busyness,
      });
    }
    for (const search of [
      '',
      '?busyness',
      '?busyness=',
      '?busyness=abc',
      '?busyness=0.9',
      '?busyness=10.1',
      '?busyness=Infinity',
      '?busyness=%20',
    ]) {
      expect(levelScenario(false, false, map, search).demand).toMatchObject({
        busyness: defaultBusyness,
      });
    }
  }
});
it('combines valid busyness with chaos', () => {
  expect(levelScenario(false, false, undefined, '?busyness=8&chaos=0.3')).toMatchObject({
    demand: { busyness: 8 },
    chaos: { share: 0.3 },
  });
});
it('does not alter benchmark or smoke scenarios', () => {
  expect(levelScenario(true, false, undefined, '?chaos=0.1')).toEqual(levelScenario(true));
  expect(levelScenario(false, true, undefined, '?chaos=0.1')).toEqual(levelScenario(false, true));
  expect(levelScenario(true, false, undefined, '?busyness=8')).toEqual(levelScenario(true));
  expect(levelScenario(false, true, undefined, '?busyness=8')).toEqual(levelScenario(false, true));
  expect(levelScenario(false, true, 'blank', '?busyness=8').demand).toMatchObject({ busyness: 8 });
});
it('keeps the benchmark and smoke tests calm, and leaves the demo town and lot on the default (A19)', () => {
  // Since tow trucks came, a scenario with no share gets Normal's 6% chaos drivers.
  for (const scenario of [
    levelScenario(true),
    levelScenario(false, true),
    levelScenario(false, true, 'blank'),
    levelScenario(false, true, 'test-finish'),
    levelScenario(false, true, 'test-jam'),
  ]) {
    expect(scenario.chaos).toEqual({ share: 0 });
  }
  expect(levelScenario(false, true, 'test-chaos').chaos).toEqual({ share: 0.5 });
  expect(levelScenario(false, false).chaos).toBeUndefined();
  expect(levelScenario(false, false, 'blank').chaos).toBeUndefined();
});
