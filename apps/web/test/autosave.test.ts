import type { LaneGraph, RoadNetwork, SaveFile, Scenario } from '@gridlock/contracts';
import { g1TownScenario } from '@gridlock/sim';
import { describe, expect, it } from 'vitest';
import { Autosave, restoredScenario, type SaveStore } from '../src/save/autosave';

const level: Scenario = g1TownScenario({ busyness: 3 });
const network = (marker: string): RoadNetwork => {
  if (level.map.kind !== 'network') throw new Error('Expected a network map');
  return { ...level.map.network, nodes: [{ ...level.map.network.nodes[0]!, id: marker }] };
};
const laneGraph = {} as LaneGraph;

/** A store whose writes finish when the test says (`finish`), or at once with `instant`. */
function slowStore({ fail = false, instant = false } = {}) {
  const saves = new Map<string, SaveFile>();
  const puts: string[] = [];
  const unfinished: (() => void)[] = [];
  const store: SaveStore = {
    get: async (key) => {
      if (fail) throw new Error('no storage');
      return saves.get(key);
    },
    put: (key, value) => {
      if (fail) return Promise.reject(new Error('no storage'));
      puts.push(value.network!.nodes[0]!.id);
      saves.set(key, value);
      if (instant) return Promise.resolve();
      return new Promise<void>((resolve) => unfinished.push(resolve));
    },
    delete: async (key) => {
      if (fail) throw new Error('no storage');
      saves.delete(key);
    },
  };
  const finish = async () => {
    unfinished.shift()?.();
    // Let the write loop move on.
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  return { store, saves, puts, finish };
}

describe('autosave (B13)', () => {
  it('saves the town at once and restores it as the map', async () => {
    const { store } = slowStore({ instant: true });
    const saves = new Autosave(store, level);
    expect(await saves.restore()).toBeNull();
    saves.changed(network('built'), laneGraph);
    await saves.flush();
    const restored = await new Autosave(store, level).restore();
    expect(restored?.map).toEqual({ kind: 'network', network: network('built') });
    expect(restored?.id).toBe(level.id);
    expect(restored?.demand).toEqual(level.demand);
  });

  it('writes one town at a time, and only the latest of a burst after the first', async () => {
    const { store, puts, finish } = slowStore();
    const saves = new Autosave(store, level);
    saves.changed(network('first'), laneGraph);
    saves.changed(network('second'), laneGraph);
    saves.changed(network('third'), laneGraph);
    expect(puts).toEqual(['first']);
    await finish();
    expect(puts).toEqual(['first', 'third']);
    const flushed = saves.flush();
    await finish();
    await flushed;
    expect(puts).toEqual(['first', 'third']);
  });

  it('forgets the town on "Start over", including a change not yet written', async () => {
    const { store, saves: stored, puts, finish } = slowStore();
    const saves = new Autosave(store, level);
    saves.changed(network('kept'), laneGraph);
    saves.changed(network('waiting'), laneGraph);
    const cleared = saves.clear();
    await finish();
    await cleared;
    expect(puts).toEqual(['kept']);
    expect(stored.size).toBe(0);
    expect(await saves.restore()).toBeNull();
  });

  it('goes on without saving when there is no storage', async () => {
    const saves = new Autosave(slowStore({ fail: true }).store, level);
    expect(await saves.restore()).toBeNull();
    saves.changed(network('lost'), laneGraph);
    await expect(saves.flush()).resolves.toBeUndefined();
    await expect(saves.clear()).resolves.toBeUndefined();
  });
});

describe('restoredScenario', () => {
  const save = { version: 1, scenario: level, network: network('saved') };

  it('uses only a save of this level with a road network', () => {
    expect(restoredScenario(level, save)?.map).toEqual({
      kind: 'network',
      network: network('saved'),
    });
    expect(restoredScenario(level, { ...save, scenario: { ...level, id: 'other' } })).toBeNull();
    expect(restoredScenario(level, { ...save, version: 2 })).toBeNull();
    expect(restoredScenario(level, { ...save, network: { nodes: [] } })).toBeNull();
    expect(restoredScenario(level, undefined)).toBeNull();
    expect(restoredScenario(level, 'junk')).toBeNull();
  });
});
