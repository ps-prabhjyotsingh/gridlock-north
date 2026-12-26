import { describe, expect, it } from 'vitest';
import onV1 from '../../../content/rules/ON-v1.json';
import { RuleIdSchema, RulesPackSchema, contractJsonSchemas, type RulesPack } from '../src/index';

function pack(): RulesPack {
  return JSON.parse(JSON.stringify(RulesPackSchema.parse(onV1))) as RulesPack;
}

function issues(value: unknown): string[] {
  const result = RulesPackSchema.safeParse(value);
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
}

describe('ON-v1 rules pack', () => {
  it('is valid, and sources every rule once', () => {
    expect(issues(onV1)).toEqual([]);
    const rules = pack().sources.map((source) => source.rule);
    expect(rules.sort()).toEqual([...RuleIdSchema.options].sort());
  });

  it('gives a default limit for every road class within the legal range', () => {
    const { speed } = pack();
    for (const kmh of Object.values(speed.defaultByClassKmh)) {
      expect(kmh).toBeGreaterThanOrEqual(speed.legalMinKmh);
      expect(kmh).toBeLessThanOrEqual(speed.legalMaxKmh);
    }
  });
});

describe('RulesPackSchema', () => {
  it('refuses a rule listed twice or left out', () => {
    const twice = pack();
    twice.sources.push({ ...twice.sources[0]! });
    expect(issues(twice)).toEqual(['Rule "default_speed_limit" is listed twice']);
    const missing = pack();
    missing.sources = missing.sources.filter((source) => source.rule !== 'move_over');
    expect(issues(missing)).toEqual(['Rule "move_over" has no source']);
  });

  it('refuses an unknown rule and a source without a summary', () => {
    const unknown = pack() as unknown as { sources: { rule: string }[] };
    unknown.sources[0]!.rule = 'jaywalking_fine';
    expect(issues(unknown)).not.toEqual([]);
    const blank = pack();
    blank.sources[0]!.summary = '';
    expect(issues(blank)).not.toEqual([]);
  });

  it('refuses a missing road class, a backwards school window and an upside-down range', () => {
    const noArterial = pack() as unknown as { speed: { defaultByClassKmh: object } };
    noArterial.speed.defaultByClassKmh = { local: 40, collector: 50 };
    expect(issues(noArterial)).not.toEqual([]);
    const backwards = pack();
    backwards.speed.schoolZoneTimes = [[34200, 27000]];
    expect(issues(backwards)).toEqual(['A window must end after it starts']);
    const upsideDown = pack();
    upsideDown.speed.legalMinKmh = 90;
    expect(issues(upsideDown)).toContain('The legal minimum is above the maximum');
  });

  it('keeps class defaults and school-zone options inside the legal range and on its step', () => {
    const tooFast = pack();
    tooFast.speed.defaultByClassKmh.arterial = 90;
    expect(issues(tooFast)).toEqual(['90 km/h is outside 30–80 or off the 10 km/h step']);
    const offStep = pack();
    offStep.speed.schoolZoneKmh = [40, 35];
    expect(issues(offStep)).toEqual(['35 km/h is outside 30–80 or off the 10 km/h step']);
    const tooSlow = pack();
    tooSlow.speed.schoolZoneKmh = [20];
    expect(issues(tooSlow)).toEqual(['20 km/h is outside 30–80 or off the 10 km/h step']);
  });

  it('has a JSON Schema for tools outside TypeScript', () => {
    expect(contractJsonSchemas().RulesPack).toMatchObject({ type: 'object' });
  });
});
