import type { LaneArrow, RoadClass } from '@gridlock/contracts';
import { ON_V1, defaultLimitKmh } from '@gridlock/rules';
import type { Tags } from './extract';

// What a street's OpenStreetMap tags say, with Ontario's defaults for what
// they don't (docs/design/handoff/10-real-maps.md, Roads).

export function roadClassOf(highway: string): RoadClass {
  if (/^(trunk|primary|secondary)/.test(highway)) return 'arterial';
  return highway.startsWith('tertiary') ? 'collector' : 'local';
}

/** Lanes each way when nothing says otherwise. */
export const DEFAULT_LANES: Readonly<Record<RoadClass, number>> = {
  arterial: 2,
  collector: 1,
  local: 1,
};

/** The most lanes the network contract allows one way. */
const MAX_LANES = 6;

/** Lanes along a way, forward being the way's own direction. */
export interface Layout {
  forward: number;
  backward: number;
  /** A two-way left-turn lane down the middle, counted in neither direction. */
  centre: boolean;
}

export type OneWay = 'no' | 'forward' | 'backward';

export function oneWayOf(tags: Tags): OneWay {
  const value = tags['oneway'];
  if (value === '-1' || value === 'reverse') return 'backward';
  if (value === 'yes' || value === 'true' || value === '1') return 'forward';
  return value === undefined && tags['junction'] === 'roundabout' ? 'forward' : 'no';
}

const count = (value: string | undefined): number | undefined => {
  const n = Number(value);
  return value !== undefined && Number.isInteger(n) && n > 0 ? n : undefined;
};
const cap = (n: number): number => Math.min(MAX_LANES, Math.max(1, n));

/** The lanes a way is tagged with, or undefined when it has no usable tag. */
export function taggedLayout(tags: Tags): Layout | undefined {
  const total = count(tags['lanes']);
  const forward = count(tags['lanes:forward']);
  const backward = count(tags['lanes:backward']);
  const oneWay = oneWayOf(tags);
  if (oneWay !== 'no') {
    const lanes = total ?? (oneWay === 'forward' ? forward : backward);
    if (lanes === undefined) return undefined;
    return oneWay === 'forward'
      ? { forward: cap(lanes), backward: 0, centre: false }
      : { forward: 0, backward: cap(lanes), centre: false };
  }
  if (forward !== undefined || backward !== undefined) {
    const f = forward ?? Math.max(1, (total ?? backward! * 2) - backward!);
    const b = backward ?? Math.max(1, (total ?? f * 2) - f);
    const centre = tags['lanes:both_ways'] === '1' || (total !== undefined && total === f + b + 1);
    return { forward: cap(f), backward: cap(b), centre };
  }
  if (total === undefined) return undefined;
  // An odd total with no direction tags is one lane each way (or two, of
  // five) plus a two-way turn lane in the middle; a single lane is shared.
  const each = cap(Math.floor(total / 2));
  return { forward: each, backward: each, centre: total >= 3 && total % 2 === 1 };
}

export function defaultLayout(tags: Tags): Layout {
  const lanes = DEFAULT_LANES[roadClassOf(tags['highway'] ?? '')];
  const oneWay = oneWayOf(tags);
  return {
    forward: oneWay === 'backward' ? 0 : lanes,
    backward: oneWay === 'forward' ? 0 : lanes,
    centre: false,
  };
}

/** The arrows painted on each lane from the left; an empty list is a lane with none. */
export function turnLanes(value: string | undefined): LaneArrow[][] | undefined {
  if (value === undefined) return undefined;
  return value.split('|').map((lane) => {
    const arrows = new Set<LaneArrow>();
    for (const turn of lane.split(';')) {
      if (/left$/.test(turn) && !turn.startsWith('merge')) arrows.add('left');
      if (/right$/.test(turn) && !turn.startsWith('merge')) arrows.add('right');
      if (turn === 'through') arrows.add('through');
    }
    return (['left', 'through', 'right'] as const).filter((arrow) => arrows.has(arrow));
  });
}

export function speedLimitOf(tags: Tags): number {
  const match = /^(\d+)( mph)?$/.exec(tags['maxspeed'] ?? '');
  const value = match ? Math.round(Number(match[1]) * (match[2] ? 1.609344 : 1)) : 0;
  if (value > 0 && value <= 130) return value;
  return defaultLimitKmh(ON_V1, roadClassOf(tags['highway'] ?? ''));
}

export const noTrucks = (tags: Tags): boolean => tags['hgv'] === 'no';
export const noParking = (tags: Tags): boolean =>
  tags['parking:both'] === 'no' ||
  (tags['parking:left'] === 'no' && tags['parking:right'] === 'no');

/** Closed to the public's cars. */
export function isClosed(tags: Tags): boolean {
  const access = tags['motor_vehicle'] ?? tags['vehicle'] ?? tags['access'];
  return access === 'no' || access === 'private';
}
