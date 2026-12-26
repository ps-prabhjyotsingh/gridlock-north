import { DAY_S, type RoadClass, type RulesPack } from '@gridlock/contracts';
import {
  drivingSide,
  id,
  intersections,
  parking,
  pedestrians,
  specialVehicles,
  speed,
  speedUnit,
  version,
} from '../../../content/rules/ON-v1.json';

// Rules packs (C10) as the sim and the editor read them (A15). Only the
// parameters are bundled: the pack's jurisdiction and sources are for the HTA
// review and stay out of the app, since a bundler drops JSON keys nobody
// imports. content/rules/ON-v1.json is checked against RulesPackSchema in this
// package's tests, so nothing parses it at run time.

/** The parts of a rules pack the game uses while it runs. */
export type RuleParams = Omit<RulesPack, 'jurisdiction' | 'sources'>;

/** Ontario, the only pack in the MVP. */
export const ON_V1 = {
  id,
  version,
  drivingSide,
  speedUnit,
  speed,
  intersections,
  pedestrians,
  specialVehicles,
  parking,
} as RuleParams;

const PACKS: Readonly<Record<string, RuleParams>> = { [ON_V1.id]: ON_V1 };

/** The pack a scenario names in `rulesPackId`. */
export function rulesPack(packId: string): RuleParams {
  const pack = PACKS[packId];
  if (!pack) throw new Error(`Unknown rules pack "${packId}"`);
  return pack;
}

/** The limit a new road gets for its class, and an imported road with none tagged. */
export function defaultLimitKmh(pack: RuleParams, roadClass: RoadClass): number {
  return pack.speed.defaultByClassKmh[roadClass];
}

/**
 * Whether school zones apply at `clockS` on the game clock (seconds since
 * Monday 00:00): Monday to Friday, inside one of the pack's windows. Only
 * floor, remainder and comparisons, so it is exact in every browser.
 */
export function isSchoolTime(pack: RuleParams, clockS: number): boolean {
  const weekday = Math.floor(clockS / DAY_S) % 7;
  if (weekday >= 5) return false;
  const timeOfDay = clockS % DAY_S;
  return pack.speed.schoolZoneTimes.some(([from, to]) => timeOfDay >= from && timeOfDay < to);
}
