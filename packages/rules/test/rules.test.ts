import { DAY_S, RulesPackSchema } from '@gridlock/contracts';
import { describe, expect, it } from 'vitest';
import onV1 from '../../../content/rules/ON-v1.json';
import { ON_V1, defaultLimitKmh, isSchoolTime, rulesPack } from '../src/index';

const at = (weekday: number, hours: number, minutes = 0) =>
  weekday * DAY_S + hours * 3600 + minutes * 60;

describe('ON-v1', () => {
  it('is a valid pack, and the bundled parameters match the file', () => {
    const pack: Record<string, unknown> = RulesPackSchema.parse(onV1);
    const reviewOnly = ['jurisdiction', 'sources'];
    const params = Object.keys(pack).filter((key) => !reviewOnly.includes(key));
    expect(Object.keys(ON_V1).sort()).toEqual(params.sort());
    for (const key of params) expect(ON_V1[key as keyof typeof ON_V1]).toEqual(pack[key]);
  });

  it('is found by its id, and an unknown id is refused', () => {
    expect(rulesPack('ON-v1')).toBe(ON_V1);
    expect(() => rulesPack('QC-v1')).toThrow('Unknown rules pack "QC-v1"');
  });

  it('gives new roads 40, 50 and 60 km/h by class', () => {
    expect(defaultLimitKmh(ON_V1, 'local')).toBe(40);
    expect(defaultLimitKmh(ON_V1, 'collector')).toBe(50);
    expect(defaultLimitKmh(ON_V1, 'arterial')).toBe(60);
  });
});

describe('isSchoolTime', () => {
  it('holds inside the windows on weekdays, from the start up to the end', () => {
    expect(isSchoolTime(ON_V1, at(0, 7, 30))).toBe(true);
    expect(isSchoolTime(ON_V1, at(2, 8, 15))).toBe(true);
    expect(isSchoolTime(ON_V1, at(4, 15, 0))).toBe(true);
    expect(isSchoolTime(ON_V1, at(0, 9, 30))).toBe(false);
    expect(isSchoolTime(ON_V1, at(0, 7, 29))).toBe(false);
    expect(isSchoolTime(ON_V1, at(1, 10, 0))).toBe(false);
  });

  it('never holds at weekends, and keeps counting weeks past Sunday', () => {
    expect(isSchoolTime(ON_V1, at(5, 8, 15))).toBe(false);
    expect(isSchoolTime(ON_V1, at(6, 8, 15))).toBe(false);
    expect(isSchoolTime(ON_V1, at(7, 8, 15))).toBe(true);
    expect(isSchoolTime(ON_V1, at(12, 8, 15))).toBe(false);
  });
});
