import type { Edit, Scenario } from '@gridlock/contracts';
import { describe, expect, it } from 'vitest';
import { g1TownScenario } from '../src/g1-town';
import { Session, replay } from '../src/session';
import { Simulation } from '../src/simulation';
import { buildSpikeGrid, SPIKE_DEFAULT_SEED } from '../src/spike-grid';

/**
 * Golden replays: the spike scenario's state hash at fixed ticks. If a change
 * alters these on purpose, say why in the merge request and update the values
 * in the same commit (see AGENTS.md).
 *
 * A6 changed them: the spike grid is now a road network built into lanes by
 * `buildLaneGraph` (geometry setbacks, cubic turn curves, network-derived lane
 * ids and order) instead of a hand-made lane graph.
 *
 * A8 changed the later ones: cars now give way at junctions. Left turns wait
 * for oncoming traffic, right turns go on red after a full stop, and most
 * drivers wait for room past a junction. Spawning is unchanged, so tick 0 is.
 * The review fixes in the same MR (cars held at the line decide again; only
 * a waiting left turn clears on amber; stops register within IDM's gap of the
 * line) changed them once more. So did the collision fixes after that: cars
 * slow for turns before the junction, give way for as long as they need to
 * get clear, and expect a stopped car to pull away rather than crawl. Then
 * conflicts became stretches rather than points, and cars that leave one lane
 * by different turns keep following until their paths part, and cars give
 * way to a car still clearing a late amber. Finding stretches with half a
 * sample step to spare, so no close pass is missed, changed them again.
 *
 * A10 changed all three: each car now drives to a random destination by the
 * fastest route instead of turning at random, so even tick 0's next lanes
 * differ (spawning is unchanged). Then a car faster than its turn's limit
 * judging gaps by the time it really takes to clear (it slows for the turn)
 * changed the last one.
 *
 * Left turns finishing on amber (decided 2026-11-05) changed the last two:
 * cars behind the front car now stop for an amber they can stop for, traffic
 * facing amber or red holds a left turn back only if it can no longer stop,
 * and a left turn waiting at the line since before the amber finishes
 * through the amber and its phase's all-red.
 *
 * Giving way to committed cars (2026-11-06) changed the last two: a car with
 * right of way now waits for a car already committed to crossing its path
 * (committed cars don't look again), where before it drove on unless that
 * car was already in the junction.
 *
 * Drivers' own draws (2026-11-11) changed every value in this file. A car's
 * next destination, a trip driver's desired speed and a chaos driver's type
 * and chances used to come from streams all cars shared, in the order cars
 * happened to ask; so one edit shifted them for every car after. Each driver
 * now draws from its own key (see `keyedRandom`), and a fixed-fleet car's
 * n-th destination is fixed by the car, not by who arrived before it. Where
 * cars spawn is unchanged; tick 0 differs because each car's first
 * destination does. A replay with edits now keeps the same trips and drivers
 * (replay-drivers.test.ts).
 */
const GOLDEN: Record<number, string> = {
  0: 'cc007f4d',
  600: '41e7e315',
  3000: '92c8cdc9',
};

describe('golden replay: spike grid, seed 42, 1,000 cars', () => {
  it('matches the recorded state hashes', () => {
    const sim = new Simulation(buildSpikeGrid(), SPIKE_DEFAULT_SEED, 1000);
    const actual: Record<number, string> = { 0: sim.stateHash() };
    for (let t = 1; t <= 3000; t++) {
      sim.step();
      if (t in GOLDEN) actual[t] = sim.stateHash();
    }
    expect(actual).toEqual(GOLDEN);
  });
});

/**
 * Golden replay with chaos drivers (A16, decision 29): the same spike run
 * with 10% chaos drivers of all six types. The goldens above stay chaos-free;
 * chaos draws are apart from every other draw, so tick 0 matches the spike's.
 *
 * A17 changed 600 and 3000: crashed cars now stop where they hit (only when
 * a chaos driver is taking its risky move) and leave 2 game minutes later,
 * and chaos drivers got riskier so incidents happen: runners go up to 10 s
 * into the red, weavers ask more of the car they cut in front of,
 * look-aways last longer, and speeders brake later.
 *
 * A19 changed 3000: wrecks and broken-down cars no longer leave on their own
 * after 2 game minutes. A tow truck comes from the map edge (the spike has no
 * tow yard), works there 2 game minutes and takes them away.
 */
const CHAOS_GOLDEN: Record<number, string> = {
  0: 'cc007f4d',
  600: '2229aebe',
  3000: '1a574f65',
};

describe('golden replay: spike grid with 10% chaos drivers', () => {
  it('matches the recorded state hashes', () => {
    const sim = new Simulation(buildSpikeGrid(), SPIKE_DEFAULT_SEED, 1000, {
      chaos: { share: 0.1, weights: [0, 1, 1, 1, 1, 1, 1] },
    });
    const actual: Record<number, string> = { 0: sim.stateHash() };
    for (let t = 1; t <= 3000; t++) {
      sim.step();
      if (t in CHAOS_GOLDEN) actual[t] = sim.stateHash();
    }
    expect(actual).toEqual(CHAOS_GOLDEN);
  });
});

/**
 * Golden replay with edits (A13): G1's rush hour at busyness 3, with two-lane
 * arterials, every M1 control and trip demand, and three edits as a player
 * would make them: an all-way stop becomes a signal, a local street becomes
 * one-way, and a stretch of the main arterial goes (taking a car with it).
 * Ticks count from the end of the warm-up, at 7:00. Same rules as above for
 * changing the values. Left turns finishing on amber changed all four (tick 0
 * comes after the warm-up hour, which has signals). Giving way to committed
 * cars changed tick 1500 only: one car waited for another, and by 3000 the
 * town is back in the same state.
 */
const G1_EDITS: Record<number, Edit[]> = {
  600: [{ op: 'setControl', nodeId: 'n2_2', control: 'signal' }],
  1200: [{ op: 'setLanes', roadId: 'h1_1', direction: 'backward', lanes: [] }],
  1800: [{ op: 'removeRoad', roadId: 'h4_2' }],
};
const G1_GOLDEN: Record<number, string> = {
  0: '5e4dcc8e',
  600: 'd20a02df',
  1500: 'f674f097',
  3000: 'd81d6e98',
};

describe('golden replay with edits: the G1 town rush hour, busyness 3', () => {
  it('matches the recorded state hashes, and a replay of its edit log matches it exactly', () => {
    // Chaos-free, as the goldens above (decision 29): since A19 a scenario
    // with no share gets Normal's 6%.
    const scenario: Scenario = { ...g1TownScenario({ busyness: 3 }), chaos: { share: 0 } };
    const session = new Session(scenario);
    const actual: Record<number, string> = { 0: session.sim.stateHash() };
    let removed = 0;
    for (let t = 1; t <= 3000; t++) {
      const edits = G1_EDITS[t - 1];
      if (edits) removed += session.edit(structuredClone(edits)).removedAgents;
      session.step();
      if (t in G1_GOLDEN) actual[t] = session.sim.stateHash();
    }
    expect(actual).toEqual(G1_GOLDEN);
    expect(removed).toBe(1);
    const again = replay(scenario, session.log, session.warmupTicks + 3000);
    expect(again.sim.stateHash()).toBe(session.sim.stateHash());
    expect(again.demand!.trips).toEqual(session.demand!.trips);
  });
});
