import { JunctionDelaysEventSchema, type JunctionDelaysEvent } from '@gridlock/contracts';
import { describe, expect, it } from 'vitest';
import { elmvaleRushScenario } from '../src/levels';
import { Session, textHash } from '../src/session';
import { spikeGridScenario } from '../src/spike-grid';

// Per-junction trip delays for the result chip (C12): one event per whole game
// minute after the start time, keyed by run.

/** Run `ticks` ticks and collect the minutes that closed. */
function run(session: Session, ticks: number): JunctionDelaysEvent[] {
  const out: JunctionDelaysEvent[] = [];
  for (let t = 0; t < ticks && !session.ended; t++) {
    session.step();
    out.push(...session.takeJunctionDelays());
  }
  return out;
}

/** Nodes where three or more roads meet. */
function junctionIds(session: Session): Set<string> {
  const roads = new Map<string, number>();
  for (const road of session.network!.roads) {
    roads.set(road.fromNodeId, (roads.get(road.fromNodeId) ?? 0) + 1);
    roads.set(road.toNodeId, (roads.get(road.toNodeId) ?? 0) + 1);
  }
  return new Set([...roads].filter(([, n]) => n >= 3).map(([id]) => id));
}

// A game minute is 4 sim seconds on Elmvale (15 game seconds each): 40 ticks.
const TICKS = 600;

describe('junction delays (C12)', () => {
  it('sends every whole minute in order, valid, from junctions only', () => {
    const session = new Session(elmvaleRushScenario());
    const junctions = junctionIds(session);
    const events = run(session, TICKS);
    expect(events.map((e) => e.minute)).toEqual([...Array(15).keys()]);
    let trips = 0;
    for (const event of events) {
      expect(JunctionDelaysEventSchema.parse(event)).toEqual(event);
      expect(event.run).toEqual(session.runKey);
      for (const entry of event.junctions) {
        expect(junctions.has(entry.nodeId)).toBe(true);
        trips += entry.trips;
      }
      // In node order, so the same run always gives the same text.
      const ids = event.junctions.map((j) => j.nodeId);
      expect(ids).toEqual([...ids].sort());
    }
    // A morning rush: plenty of trips to compare.
    expect(trips).toBeGreaterThan(100);
  });

  it('gives the same minutes for the same run, and a rewind with no edits gives the same again', () => {
    const first = new Session(elmvaleRushScenario());
    const a = run(first, TICKS);
    const b = run(new Session(elmvaleRushScenario()), TICKS);
    expect(b).toEqual(a);
    const again = run(first.restart(), TICKS);
    expect(again).toEqual(a);
  });

  it('changes the run key with each edit, and a replay on the edited map has a key of its own', () => {
    const session = new Session(elmvaleRushScenario());
    const before = session.runKey;
    run(session, 100);
    const road = session.network!.roads[0]!;
    session.edit([{ op: 'updateRoad', roadId: road.id, speedLimitKmh: 30 }]);
    const after = session.runKey;
    expect(after.seed).toBe(before.seed);
    expect(after.editsHash).not.toBe(before.editsHash);
    const events = run(session, 100);
    expect(events.length).toBeGreaterThan(0);
    for (const event of events) expect(event.run).toEqual(after);
    // The replay starts on the edited map: a new key, the same again on a second replay.
    const replay = session.restart();
    expect(replay.runKey.editsHash).not.toBe(after.editsHash);
    expect(replay.restart().runKey).toEqual(replay.runKey);
  });

  it('times a trip from joining the road to leaving the junction, never less than its delay', () => {
    const events = run(new Session(elmvaleRushScenario()), TICKS);
    for (const { junctions } of events) {
      for (const entry of junctions) {
        expect(entry.throughS).toBeGreaterThan(0);
        expect(entry.delayS).toBeLessThanOrEqual(entry.throughS);
        // On a town street a trip through a junction takes seconds, not hours.
        expect(entry.throughS / entry.trips).toBeLessThan(600);
      }
    }
  });

  it('gives a fixed fleet’s first trips their time alone too, not none (Codex, !125)', () => {
    // 20 cars on an open grid. In the first game minute almost every trip is
    // a car's first; with no time alone for those, the delay share was 0.196
    // (it is 0.114 counting the lane ahead of where each car started).
    const session = new Session(spikeGridScenario({ agents: 20 }));
    const [first] = run(session, 700);
    const through = first!.junctions.reduce((sum, j) => sum + j.throughS, 0);
    const delay = first!.junctions.reduce((sum, j) => sum + j.delayS, 0);
    expect(delay / through).toBeLessThan(0.15);
  });

  it('keeps what a car drove before an edit and takes the rest of its lane at the new limit (Codex, !125)', () => {
    const session = new Session(elmvaleRushScenario());
    const sim = session.sim;
    // A car early on a road lane (not inside a junction).
    const i = [...sim['agentLane'].keys()].find((k) => {
      const lane = sim['agentLane'][k]!;
      return !sim['laneIsConnector'][lane] && sim['agentS'][k]! < sim['laneLength'][lane]! / 2;
    })!;
    const id = sim['agentId'][i]!;
    const lane0 = sim['agentLane'][i]!;
    const length0 = sim['laneLength'][lane0]!;
    const left0 = ((length0 - sim['agentS'][i]!) / length0) * sim['laneFree'][lane0]!;
    const join0 = sim['agentJoinFree'][i]!;
    const road = session.laneGraph.lanes[lane0]!.roadId!;
    session.edit([{ op: 'updateRoad', roadId: road, speedLimitKmh: 20 }]);
    const k = [...sim['agentId']].indexOf(id);
    const lane1 = sim['agentLane'][k]!;
    const length1 = sim['laneLength'][lane1]!;
    const left1 = ((length1 - sim['agentS'][k]!) / length1) * sim['laneFree'][lane1]!;
    // The rest of the lane takes longer alone at 20 km/h, and the baseline says so.
    expect(left1).toBeGreaterThan(left0);
    expect(sim['agentJoinFree'][k]).toBeCloseTo(join0 - left0 + left1, 9);
  });

  it('hashes text the same way everywhere', () => {
    expect(textHash('')).toBe(textHash(''));
    expect(textHash('gridlock')).toMatch(/^[0-9a-f]{14}$/);
    expect(textHash('gridlock')).not.toBe(textHash('gridlocK'));
    // Pinned: a change here changes every saved comparison's keys.
    expect(textHash('gridlock')).toBe(PINNED);
  });
});

const PINNED = '00106620e2767c';
