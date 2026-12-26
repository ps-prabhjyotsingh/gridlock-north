import type { Goal } from '@gridlock/contracts';
import { describe, expect, it } from 'vitest';
import {
  dollars,
  goalFigure,
  goalInView,
  goalsMet,
  loadPercent,
  meterPercent,
  meterState,
  moneyShort,
  starText,
  stepSpeed,
  veilAnnouncement,
} from '../src/hud/run-view';
import { t } from '../src/i18n';

describe('the loading veil', () => {
  it('fills its bar in steps: the roads within the first 60%, the traffic within the rest', () => {
    expect(loadPercent('roads')).toBeGreaterThan(0);
    expect(loadPercent('roads')).toBeLessThan(60);
    expect(loadPercent('traffic')).toBeGreaterThanOrEqual(60);
    expect(loadPercent('traffic')).toBeLessThan(100);
  });

  it('has a line for every step the worker reports', () => {
    for (const step of ['roads', 'traffic'] as const) {
      expect(t(`loading.${step}`)).not.toBe(`loading.${step}`);
    }
  });

  it('tells a screen reader once that the page is opening, and nothing for a routine later load', () => {
    const say = (later: boolean, told: boolean, slow: boolean) =>
      veilAnnouncement({ later, told, slow });
    // The first load: nothing until its live region is on the page, then the plain title.
    expect(say(false, false, false)).toBeNull();
    expect(say(false, true, false)).toBe('loading.titlePlain');
    // A rewind or another try, over in a moment: silence.
    expect(say(true, false, false)).toBeNull();
    expect(say(true, true, false)).toBeNull();
  });

  it('says a load is still working after 8 seconds, whether it is the first or a later one', () => {
    for (const later of [false, true]) {
      expect(veilAnnouncement({ later, told: true, slow: true })).toBe('loading.slow');
    }
    expect(t('loading.slow')).not.toBe('loading.slow');
  });
});

describe('the chips and the play bar', () => {
  const short = (amount: number, whole = false): string => {
    const { key, params } = moneyShort(amount, whole);
    return t(key, params);
  };

  it('shortens money, rounding down so it never shows more than there is', () => {
    expect(short(2_500_000)).toBe('$2.5M');
    expect(short(2_449_999)).toBe('$2.4M');
    expect(short(2_000_000)).toBe('$2M');
    expect(short(1_000_000)).toBe('$1M');
    expect(short(999_999)).toBe('$999K');
    expect(short(700_000)).toBe('$700K');
    expect(short(10_000)).toBe('$10K');
    expect(short(9_999)).toBe('$9,999');
    expect(short(0)).toBe('$0');
  });

  it('drops the decimal for the narrowest phones', () => {
    expect(short(2_500_000, true)).toBe('$2M');
    expect(short(2_999_999, true)).toBe('$2M');
    expect(short(1_000_000, true)).toBe('$1M');
    expect(short(700_000, true)).toBe('$700K');
  });

  it('steps the speed down and up, and stops at either end', () => {
    expect(stepSpeed(0, 1)).toBe(1);
    expect(stepSpeed(1, 1)).toBe(2);
    expect(stepSpeed(2, 1)).toBe(4);
    expect(stepSpeed(4, 1)).toBe(4);
    expect(stepSpeed(4, -1)).toBe(2);
    expect(stepSpeed(1, -1)).toBe(0);
    expect(stepSpeed(0, -1)).toBe(0);
  });

  it('names the first goal not met beside the stars, or the first', () => {
    const goals = ['a', 'b', 'c'].map((id): Goal => ({
      id,
      kind: 'no_crashes',
      labelKey: `goal.${id}`,
    }));
    const run = (...met: boolean[]) => ({
      goals: met.map((value, k) => ({ id: goals[k]!.id, met: value })),
    });
    expect(goalInView({ goals }, null)).toEqual({ number: 1, goal: goals[0] });
    expect(goalInView({ goals }, run(true, false, false))).toEqual({ number: 2, goal: goals[1] });
    expect(goalInView({ goals }, run(true, true, true))).toEqual({ number: 1, goal: goals[0] });
    expect(goalInView({ goals: [] }, null)).toBeNull();
  });
});

describe('the gridlock meter in the HUD', () => {
  it('is good under half, a warning from half, and an alarm from 85%', () => {
    expect(meterState(0)).toBe('good');
    expect(meterState(0.499)).toBe('good');
    expect(meterState(0.5)).toBe('warn');
    expect(meterState(0.849)).toBe('warn');
    expect(meterState(0.85)).toBe('alarm');
    expect(meterState(1)).toBe('alarm');
  });

  it('shows a whole percentage, and 100 only when full', () => {
    expect(meterPercent(0)).toBe(0);
    expect(meterPercent(0.586)).toBe(59);
    expect(meterPercent(0.999)).toBe(99);
    expect(meterPercent(1)).toBe(100);
  });
});

describe('money and stars', () => {
  it('groups dollars by thousands', () => {
    expect(dollars(0)).toBe('0');
    expect(dollars(950)).toBe('950');
    expect(dollars(40_000)).toBe('40,000');
    expect(dollars(2_500_000)).toBe('2,500,000');
    expect(dollars(-12_500)).toBe('−12,500');
  });

  it('draws a filled star for each goal met', () => {
    expect(starText(0, 3)).toBe('☆☆☆');
    expect(starText(2, 3)).toBe('★★☆');
    expect(starText(3, 3)).toBe('★★★');
    expect(starText(0, 0)).toBe('');
    expect(
      goalsMet({
        goals: [
          { id: 'a', met: true },
          { id: 'b', met: false },
          { id: 'c', value: 1, met: true },
        ],
      }),
    ).toBe(2);
  });
});

describe('a goal’s figure', () => {
  const goal = (kind: Goal['kind'], target?: number): Goal =>
    ({ id: 'g', labelKey: 'goal.g', kind, ...(target === undefined ? {} : { target }) }) as Goal;
  const say = (kind: Goal['kind'], value?: number): string | null => {
    const figure = goalFigure(goal(kind, 1), {
      id: 'g',
      met: true,
      ...(value === undefined ? {} : { value }),
    });
    return figure && t(figure.key, figure.params);
  };

  it('reads in plain words for each kind of goal', () => {
    expect(say('max_trip_delay_share', 0.689)).toBe('Trips are 69% longer');
    expect(say('max_gridlock', 0.586)).toBe('Highest gridlock this run: 59%');
    expect(say('max_spend', 700_000)).toBe('$700,000 spent');
    expect(say('no_crashes', 0)).toBe('0 crashes');
    expect(say('max_average_trip_time_s', 151.4)).toBe('151 seconds');
  });

  it('says nothing until there is a figure', () => {
    expect(say('max_trip_delay_share')).toBeNull();
    expect(goalFigure(goal('max_spend', 1), undefined)).toBeNull();
  });
});
