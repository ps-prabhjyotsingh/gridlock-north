import { describe, expect, it } from 'vitest';
import {
  AgentFlag as F,
  AgentKind as K,
  Emote as E,
  EMOTE_PRIORITY,
  type FrameEvent,
} from '@gridlock/contracts';
import {
  agentKind,
  agentState,
  agentTint,
  EmoteSelection,
  SpottedAgents,
} from '../src/rendering/agent-style';
import { EMOTE_PATHS } from '../src/rendering/agent-textures';
import { decodeFrame, type Agent } from '../src/rendering/frames';
import { LAMPS, lampFor } from '../src/rendering/vehicle-art';
import { mapTokens } from '../src/theme/map-tokens';

function frame(rows: number[][]): Map<number, Agent> {
  return decodeFrame(
    {
      type: 'frame',
      tick: 10,
      simTimeS: 1,
      agents: new Float32Array(rows.flat()).buffer,
      agentCount: rows.length,
      laneSignals: new ArrayBuffer(0),
    } satisfies FrameEvent,
    0,
  ).agents;
}
const row = (id: number, emote = 0, x = 0, flags = 0) => [id, x, 0, 0, 5, K.car, flags, emote];

describe('prototype emotes', () => {
  it('caps a 1,000-agent frame by contract priority before distance', () => {
    const agents = frame(Array.from({ length: 1000 }, (_, id) => row(id, E.longQueue, id / 100)));
    agents.get(999)!.emote = E.crashed;
    const selection = new EmoteSelection();
    const storage = selection.agents;
    selection.select([...agents.values()], 0, 0, 100, 100);
    expect(selection.count).toBe(8);
    expect(selection.agents.map((a) => a?.id)).toEqual([999, 0, 1, 2, 3, 4, 5, 6]);
    selection.select([], 0, 0, 100, 100);
    expect(selection.agents).toBe(storage);
    expect(selection.count).toBe(0);
    expect(selection.agents.every((a) => a === undefined)).toBe(true);
  });
  it('uses every contract priority, camera centre, stable ties and visible agents only', () => {
    const selection = new EmoteSelection();
    const all = [...frame(EMOTE_PRIORITY.map((emote, id) => row(id, emote, 15 - id))).values()];
    selection.select(all.reverse(), 0, 0, 100, 100);
    expect(selection.agents.map((a) => a?.emote)).toEqual(EMOTE_PRIORITY.slice(0, 8));
    selection.select(
      [
        ...frame([
          row(3, E.crashed, 100),
          row(2, E.longRed, 12),
          row(1, E.longRed, 8),
          row(4, E.none),
          row(5, 99),
        ]).values(),
      ],
      10,
      0,
      20,
      20,
    );
    expect(selection.agents.slice(0, selection.count).map((a) => a?.id)).toEqual([1, 2]);
  });
  it('has 15 distinct language-free glyphs', () => {
    expect(
      Object.keys(EMOTE_PATHS)
        .map(Number)
        .sort((a, b) => a - b),
    ).toEqual([...EMOTE_PRIORITY].sort((a, b) => a - b));
    expect(new Set(Object.values(EMOTE_PATHS).map((p) => JSON.stringify(p))).size).toBe(15);
  });
});

describe('spotted drivers', () => {
  it('remembers any emote, even one hidden by the cap, until departure or reset', () => {
    const spotted = new SpottedAgents();
    spotted.update(frame([row(1, 0, 0, F.chaos), row(2, E.speeding, 0, F.chaos)]), 10);
    expect([...spotted.ids]).toEqual([2]);
    spotted.update(frame([row(1), row(2)]), 11);
    expect(spotted.ids.has(2)).toBe(true);
    spotted.update(frame([row(1)]), 12);
    expect(spotted.ids.size).toBe(0);
    spotted.update(frame([row(1, E.longQueue)]), 13);
    spotted.reset();
    expect(spotted.ids.size).toBe(0);
  });
  it('forgets sightings when ticks rewind', () => {
    const spotted = new SpottedAgents();
    spotted.update(frame([row(1, E.speeding)]), 10);
    spotted.update(frame([row(1)]), 0);
    expect(spotted.ids.size).toBe(0);
  });
});

describe('kind and state styles', () => {
  it('maps every kind to dimensions, with larger vans/trucks and a small pedestrian', () => {
    for (const kind of Object.values(K)) {
      expect(agentKind(kind)).toBe(kind);
      expect(mapTokens.agents.lengths[kind]).toBeGreaterThan(0);
      expect(agentTint(kind, 0, false, 0)).toBeTruthy();
    }
    expect(mapTokens.agents.lengths[K.van]).toBeGreaterThan(mapTokens.agents.lengths[K.car]);
    expect(mapTokens.agents.lengths[K.truck]).toBeGreaterThan(mapTokens.agents.lengths[K.van]);
    expect(mapTokens.agents.lengths[K.pedestrian]).toBeLessThan(mapTokens.agents.widths[K.car]);
    expect(
      new Set(
        [K.ambulance, K.fireTruck, K.towTruck, K.roadCrew].map((k) => agentTint(k, 0, false, 0)),
      ).size,
    ).toBe(4);
    expect(agentKind(999)).toBe(K.car);
  });
  it('distinguishes hazards and gives them precedence over flashing, chaos and parking', () => {
    expect(agentState(F.crashed | F.brokenDown)).toBe(1);
    expect(agentState(F.brokenDown)).toBe(2);
    expect(agentState(F.parked)).toBe(0);
    expect(agentTint(K.car, F.crashed | F.lights | F.chaos, true, 0)).toBe(
      mapTokens.color.vehicleCrash,
    );
    expect(agentTint(K.car, F.brokenDown, false, 0)).toBe(mapTokens.color.vehicleBreakdown);
    expect(agentTint(K.car, F.parked | F.chaos, true, 0)).toBe(mapTokens.color.vehicleParked);
    expect(agentTint(K.car, F.chaos, false, 0)).toBe(mapTokens.color.vehicle);
    expect(agentTint(K.car, F.chaos, true, 0)).toBe(mapTokens.color.vehicleChaos);
    expect(agentTint(K.car, 0, true, 0)).toBe(mapTokens.color.vehicle);
  });
  it('keeps the body in its kind’s colour while lights flash: the roof bar flashes instead (Codex, !127)', () => {
    for (const flag of [F.lights, F.siren]) {
      for (const kind of [K.ambulance, K.fireTruck, K.towTruck, K.roadCrew]) {
        expect(agentTint(kind, flag, false)).toBe(agentTint(kind, 0, false));
      }
    }
  });
  it('swaps the roof bar every 0.4 s of real time, and holds it still for less motion (Codex, !127)', () => {
    const at = (kind: number, now: number, steady = false) =>
      LAMPS[lampFor(kind, F.siren, now, steady)!];
    // Emergency vehicles: red and blue, swapping sides.
    expect(at(K.ambulance, 0)).toBe('sirenA');
    expect(at(K.ambulance, 0.39)).toBe('sirenA');
    expect(at(K.ambulance, 0.4)).toBe('sirenB');
    expect(at(K.fireTruck, 0.8)).toBe('sirenA');
    // Tow trucks and road crews: amber.
    expect(at(K.towTruck, 0)).toBe('workA');
    expect(at(K.roadCrew, 0.4)).toBe('workB');
    // Reduced motion: a steady split bar, a steady amber bar.
    expect(at(K.ambulance, 0.4, true)).toBe('sirenA');
    expect(at(K.towTruck, 0.4, true)).toBe('workA');
  });
});
