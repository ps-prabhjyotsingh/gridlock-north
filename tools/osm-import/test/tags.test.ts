import { describe, expect, it } from 'vitest';
import {
  defaultLayout,
  isClosed,
  oneWayOf,
  roadClassOf,
  speedLimitOf,
  taggedLayout,
  turnLanes,
} from '../src/tags';

describe('lanes', () => {
  it.each([
    [{ lanes: '2' }, [1, 1, false]],
    [{ lanes: '4' }, [2, 2, false]],
    [{ lanes: '1' }, [1, 1, false]],
    [{ lanes: '3' }, [1, 1, true]],
    [{ lanes: '5' }, [2, 2, true]],
    [{ lanes: '3', 'lanes:forward': '1', 'lanes:backward': '2' }, [1, 2, false]],
    [{ lanes: '3', 'lanes:forward': '2' }, [2, 1, false]],
    [{ 'lanes:forward': '2' }, [2, 2, false]],
    [{ lanes: '3', 'lanes:forward': '1', 'lanes:backward': '1' }, [1, 1, true]],
    [{ lanes: '2', oneway: 'yes' }, [2, 0, false]],
    [{ lanes: '2', oneway: '-1' }, [0, 2, false]],
    [{ lanes: '20' }, [6, 6, false]],
  ])('%o', (tags, [forward, backward, centre]) => {
    expect(taggedLayout(tags as Record<string, string>)).toEqual({ forward, backward, centre });
  });

  it('has no answer for a way without lane tags, or with nonsense', () => {
    expect(taggedLayout({})).toBeUndefined();
    expect(taggedLayout({ lanes: 'two' })).toBeUndefined();
  });

  it('defaults by class', () => {
    expect(defaultLayout({ highway: 'primary' })).toEqual({
      forward: 2,
      backward: 2,
      centre: false,
    });
    expect(defaultLayout({ highway: 'residential', oneway: 'yes' })).toEqual({
      forward: 1,
      backward: 0,
      centre: false,
    });
  });
});

describe('other tags', () => {
  it('reads turn arrows from the left, with an empty list for a plain lane', () => {
    expect(turnLanes('left|none||through;right')).toEqual([['left'], [], [], ['through', 'right']]);
    expect(turnLanes('slight_left|merge_to_left')).toEqual([['left'], []]);
    expect(turnLanes(undefined)).toBeUndefined();
  });

  it('reads speed limits, and falls back to Ontario’s by class', () => {
    expect(speedLimitOf({ highway: 'residential', maxspeed: '30' })).toBe(30);
    expect(speedLimitOf({ highway: 'residential', maxspeed: '25 mph' })).toBe(40);
    expect(speedLimitOf({ highway: 'residential' })).toBe(40);
    expect(speedLimitOf({ highway: 'tertiary', maxspeed: 'signals' })).toBe(50);
    expect(speedLimitOf({ highway: 'secondary' })).toBe(60);
  });

  it('knows classes, one-way streets and closed streets', () => {
    expect(['primary', 'secondary', 'tertiary', 'living_street'].map(roadClassOf)).toEqual([
      'arterial',
      'arterial',
      'collector',
      'local',
    ]);
    expect(oneWayOf({ junction: 'roundabout' })).toBe('forward');
    expect(oneWayOf({ oneway: 'no' })).toBe('no');
    expect(isClosed({ access: 'private' })).toBe(true);
    expect(isClosed({ access: 'no', motor_vehicle: 'yes' })).toBe(false);
    expect(isClosed({ access: 'permissive' })).toBe(false);
  });
});
