import { AGENT_FRAME_STRIDE, Emote, type Edit, type Scenario } from '@gridlock/contracts';
import { describe, expect, it } from 'vitest';
import { g1TownScenario } from '../src/g1-town';
import { mix } from '../src/prng';
import { pickByScore } from '../src/routing';
import { Session } from '../src/session';
import { isImpatient } from '../src/simulation';
import { spikeGridScenario } from '../src/spike-grid';

// A replay with edits keeps the same trips and the same drivers: the result
// chip compares a run with the one before it "with the same traffic", so only
// the player's edits may differ between them.

/** What makes a driver: read once, when its car first appears. */
interface Driver {
  id: number;
  /** The trip it was first seen on: where from, where to and when it fell due. */
  trip: string;
  desired: number;
  chaos: number;
  impatient: boolean;
}

interface Run {
  session: Session;
  drivers: Map<number, Driver>;
  /**
   * Per driver and trip ("12 out", "12 home"), how long each look-away and
   * each gap between them lasted, in ticks, in order: the numbers a
   * distracted driver draws while it drives.
   */
  spells: Map<string, number[]>;
  /** Drives whose spells something else cut into (a near-miss, a crash, a breakdown). */
  interrupted: Set<string>;
}

/** Step a session to `ticks` past its warm-up, applying `edits` at `editAt`, and note what its drivers do. */
function run(session: Session, ticks: number, editAt?: number, edits?: Edit[]): Run {
  const drivers = new Map<number, Driver>();
  const spells = new Map<string, number[]>();
  const interrupted = new Set<string>();
  // By car id: a way home is a new car with the same driver, and starts afresh.
  const looking = new Map<number, { away: boolean; since: number }>();
  const end = session.warmupTicks + ticks;
  while (session.sim.currentTick < end) {
    if (edits && session.sim.currentTick === session.warmupTicks + editAt!) {
      session.edit(structuredClone(edits));
    }
    session.step();
    const sim = session.sim;
    const { id, key, desired, trip } = sim.agents;
    const frame = new Float32Array(sim.agentCount * AGENT_FRAME_STRIDE);
    sim.writeFrame(frame, new Uint8Array(sim.laneCount));
    for (let i = 0; i < sim.agentCount; i++) {
      // Tow trucks and road crews (A19) are on no trip.
      if (trip[i]! < 0) continue;
      const k = key[i]!;
      const record = session.demand!.trips[trip[i]!]!;
      const drive = `${k} ${record.back ? 'home' : 'out'}`;
      if (!drivers.has(k)) {
        // The car on a trip is driven by that trip's driver.
        expect(record.driver).toBe(k);
        drivers.set(k, {
          id: id[i]!,
          trip: `${record.dueTick}:${record.from}>${record.to}`,
          desired: desired[i]!,
          chaos: sim.chaosOf(i),
          impatient: isImpatient(k),
        });
      }
      const emote = frame[i * AGENT_FRAME_STRIDE + 7]!;
      if (emote !== Emote.none && emote !== Emote.distracted) interrupted.add(drive);
      const away = emote === Emote.distracted;
      const state = looking.get(id[i]!);
      if (!state) {
        looking.set(id[i]!, { away, since: sim.currentTick });
      } else if (state.away !== away) {
        const list = spells.get(drive) ?? [];
        list.push(sim.currentTick - state.since);
        spells.set(drive, list);
        looking.set(id[i]!, { away, since: sim.currentTick });
      }
    }
  }
  return { session, drivers, spells, interrupted };
}

/** The trips that fell due by themselves (not ways home, which wait for an arrival), with their drivers. */
function outbound(session: Session): string[] {
  return session
    .demand!.trips.filter((trip) => !trip.back)
    .map((trip) => `${trip.dueTick}:${trip.from}>${trip.to} by ${trip.driver}`);
}

/** Every driver seen in both runs is the same person on the same trip; returns how many, and how many changed id. */
function sameDrivers(before: Run, after: Run): { shared: number; renumbered: number } {
  let shared = 0;
  let renumbered = 0;
  for (const [key, driver] of after.drivers) {
    const same = before.drivers.get(key);
    if (!same) continue;
    shared++;
    if (same.id !== driver.id) renumbered++;
    expect({ ...driver, id: 0 }, `driver ${key}`).toEqual({ ...same, id: 0 });
  }
  return { shared, renumbered };
}

/**
 * The chances drivers take while driving are their own too: each distracted
 * driver's look-aways and the gaps between them last as long in both runs,
 * one after another. Returns how many spells matched. (A driver's first gap
 * runs from when its car set off, and its last spell may be cut short by
 * arriving, so those two are left out.)
 */
function sameSpells(before: Run, after: Run): number {
  let compared = 0;
  for (const [key, list] of after.spells) {
    const other = before.spells.get(key);
    if (!other || before.interrupted.has(key) || after.interrupted.has(key)) continue;
    const n = Math.min(list.length, other.length) - 1;
    for (let k = 1; k < n; k++) {
      expect(list[k], `driver ${key}, spell ${k}`).toBe(other[k]);
      compared++;
    }
  }
  return compared;
}

describe('a replay with edits (trips)', () => {
  // A busy town with chaos drivers, so cars wait to pull out and ids shuffle.
  const scenario: Scenario = { ...g1TownScenario({ busyness: 12 }), chaos: { share: 0.2 } };
  const TICKS = 2400;
  // A stop becomes a signal and a street becomes one-way: timing changes all over town.
  const edits: Edit[] = [
    { op: 'setControl', nodeId: 'n2_2', control: 'signal' },
    { op: 'setLanes', roadId: 'h1_1', direction: 'backward', lanes: [] },
  ];

  const before = run(new Session(scenario), TICKS);

  it('keeps the same trips and drivers when an edit lands mid-run', () => {
    const after = run(new Session(scenario), TICKS, 300, edits);
    expect(after.session.sim.stateHash()).not.toBe(before.session.sim.stateHash());
    expect(outbound(after.session)).toEqual(outbound(before.session));
    const { shared, renumbered } = sameDrivers(before, after);
    expect(shared).toBeGreaterThan(400);
    // The edit changed the order cars pulled out in, so ids alone would have
    // handed these drivers someone else's speed, bias and chaos type. (Fewer
    // since tow trucks came, A19: 7 of them in this run, from more than 10.)
    expect(renumbered).toBeGreaterThan(5);
  });

  it('keeps them through a rewind onto the edited map', () => {
    const played = new Session(scenario);
    run(played, 300, 299, edits);
    const after = run(played.restart(), TICKS);
    expect(outbound(after.session)).toEqual(outbound(before.session));
    expect(sameDrivers(before, after).shared).toBeGreaterThan(400);
    expect([...before.drivers.values()].some((driver) => driver.chaos !== 0)).toBe(true);
  });

  // Four runs of a busy town, each with its warm-up hour: a few seconds here,
  // but over a minute on CI's shared runner (the first version timed out at
  // 60 s there), hence fewer ticks than the tests above and a timeout of its own.
  it('keeps the chances each driver takes along the way', { timeout: 240_000 }, () => {
    // Every driver distracted, so there are plenty of look-aways to compare.
    const distracted: Scenario = {
      ...g1TownScenario({ busyness: 12 }),
      chaos: {
        share: 1,
        typeWeights: { speeder: 0, lane_weaver: 0, red_light_runner: 0, blocker: 0, breakdown: 0 },
      },
    };
    const ticks = 1500;
    const plain = run(new Session(distracted), ticks);
    const midRun = run(new Session(distracted), ticks, 300, edits);
    const played = new Session(distracted);
    run(played, 300, 299, edits);
    const rewound = run(played.restart(), ticks);
    expect(midRun.session.sim.stateHash()).not.toBe(plain.session.sim.stateHash());
    expect(sameSpells(plain, midRun)).toBeGreaterThan(50);
    expect(sameSpells(plain, rewound)).toBeGreaterThan(50);
  });
});

describe('a replay with edits (fixed fleet)', () => {
  /** Each car's destinations in order, by id, over `ticks`. */
  function destinations(ticks: number, editAt?: number): Map<number, string[]> {
    const session = new Session(spikeGridScenario({ agents: 300 }));
    const node = session.network!.nodes.find((n) => n.control === 'signal')!;
    const trips = new Map<number, string[]>();
    for (let t = 0; t <= ticks; t++) {
      if (t === editAt) {
        session.edit([{ op: 'setControl', nodeId: node.id, control: 'all_way_stop' }]);
      }
      const { id } = session.sim.agents;
      for (let i = 0; i < session.sim.agentCount; i++) {
        const to = session.sim.routeOf(i).at(-1);
        if (to === undefined) continue;
        const list = trips.get(id[i]!) ?? [];
        if (list.at(-1) !== to) list.push(to);
        trips.set(id[i]!, list);
      }
      session.step();
    }
    return trips;
  }

  it('sends each car to the same places in the same order', () => {
    const plain = destinations(3000);
    const edited = destinations(3000, 200);
    let later = 0;
    let differentCount = 0;
    for (const [id, list] of plain) {
      const other = edited.get(id)!;
      const n = Math.min(list.length, other.length);
      expect(other.slice(0, n), `car ${id}`).toEqual(list.slice(0, n));
      if (n > 1) later++;
      if (list.length !== other.length) differentCount++;
    }
    // Most cars reached at least one destination and picked another...
    expect(later).toBeGreaterThan(150);
    // ...and the edit did change how far some of them got.
    expect(differentCount).toBeGreaterThan(0);
  });
});

describe('picking a destination by score', () => {
  // Forty roads with made-up id hashes, ranked in id order.
  const key = Int32Array.from({ length: 40 }, (_, g) => mix(0x51ed, g) | 0);
  const rank = Int32Array.from({ length: 40 }, (_, g) => g);
  const all = Int32Array.from({ length: 40 }, (_, g) => g);
  const PICKS = 5000;

  it('moves a pick only when the road that left had won it', () => {
    const gone = 17;
    const without = all.filter((g) => g !== gone);
    let moved = 0;
    for (let pick = 0; pick < PICKS; pick++) {
      const before = pickByScore(mix(7, pick), all, key, rank);
      const after = pickByScore(mix(7, pick), without, key, rank);
      if (before === gone) {
        moved++;
        expect(after).not.toBe(gone);
      } else {
        expect(after, `pick ${pick}`).toBe(before);
      }
    }
    // About one pick in forty was that road's.
    expect(moved).toBeGreaterThan(PICKS / 80);
    expect(moved).toBeLessThan(PICKS / 20);
  });

  it('moves a pick only when the road that joined wins it', () => {
    const added = 23;
    const without = all.filter((g) => g !== added);
    for (let pick = 0; pick < PICKS; pick++) {
      const before = pickByScore(mix(7, pick), without, key, rank);
      const after = pickByScore(mix(7, pick), all, key, rank);
      if (after !== added) expect(after, `pick ${pick}`).toBe(before);
    }
  });

  it('spreads picks evenly, does not care what order the roads come in, and breaks ties by rank', () => {
    const counts = new Array<number>(40).fill(0);
    const reversed = all.slice().reverse();
    for (let pick = 0; pick < PICKS; pick++) {
      const g = pickByScore(mix(7, pick), all, key, rank);
      counts[g]!++;
      expect(pickByScore(mix(7, pick), reversed, key, rank)).toBe(g);
    }
    // 125 each on average.
    expect(Math.min(...counts)).toBeGreaterThan(80);
    expect(Math.max(...counts)).toBeLessThan(175);
    const tied = Int32Array.of(5, 5, 5);
    expect(pickByScore(1, [0, 1, 2], tied, [2, 0, 1])).toBe(1);
    expect(pickByScore(1, [], key, rank)).toBe(-1);
  });
});
