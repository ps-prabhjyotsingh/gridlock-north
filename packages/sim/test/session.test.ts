import { AGENT_FRAME_STRIDE, LaneGraphSchema, type Edit } from '@gridlock/contracts';
import { describe, expect, it } from 'vitest';
import { EditFailure } from '../src/network-edits';
import { Session, replay } from '../src/session';
import { Simulation } from '../src/simulation';
import { buildSpikeGrid, spikeGridScenario } from '../src/spike-grid';

const scenario = spikeGridScenario({ agents: 600 });

/** Cut the spike grid's top-left block: remove its four edges' first roads and a corner. */
const cut: Edit[] = [
  { op: 'removeRoad', roadId: 'r0' },
  { op: 'removeRoad', roadId: 'r1' },
  { op: 'removeNode', nodeId: 'n0_0' },
];

describe('Session', () => {
  it('starts from the spike network with the same graph as buildSpikeGrid', () => {
    const session = new Session(scenario);
    expect(session.network?.roads).toHaveLength(112);
    expect(session.laneGraph).toEqual(buildSpikeGrid());
  });

  it('removes only the cars on deleted lanes, keeping the others and their ids', () => {
    const session = new Session(scenario);
    for (let t = 0; t < 50; t++) session.sim.step();
    const before = session.sim.agents;
    const lanesOf = (graph: typeof session.laneGraph) => graph.lanes.map((lane) => lane.id);
    const oldIds = lanesOf(session.laneGraph);
    const outcome = session.edit(structuredClone(cut));
    const newIds = lanesOf(outcome.laneGraph);

    // Deleted lanes: the two roads' lanes, the corner's connectors, and the
    // connectors that used those lanes at the far ends of the two roads.
    const doomed = new Set(oldIds.filter((id) => !newIds.includes(id)));
    expect([...doomed].filter((id) => !id.includes('>')).sort()).toEqual([
      'r0/b0',
      'r0/f0',
      'r1/b0',
      'r1/f0',
    ]);
    expect([...doomed].some((id) => id.startsWith('r2/') && id.includes('>r0/'))).toBe(true);
    const survivors = new Map<number, string>();
    before.id.forEach((id, i) => {
      if (!doomed.has(oldIds[before.lane[i]!]!)) survivors.set(id, oldIds[before.lane[i]!]!);
    });
    expect(outcome.removedAgents).toBe(before.id.length - survivors.size);
    expect(outcome.removedAgents).toBeGreaterThan(0);
    expect(LaneGraphSchema.safeParse(outcome.laneGraph).success).toBe(true);
    const after = session.sim.agents;
    expect(after.id.length).toBe(survivors.size);
    after.id.forEach((id, i) => expect(newIds[after.lane[i]!]).toBe(survivors.get(id)));
    // Cars carry on driving on the edited map.
    for (let t = 0; t < 200; t++) session.sim.step();
    expect([...session.sim.agents.v].every((v) => Number.isFinite(v) && v >= 0)).toBe(true);
  });

  it('keeps every car where it is when the graph does not change', () => {
    const sim = new Simulation(buildSpikeGrid(), 7, 400);
    for (let t = 0; t < 80; t++) sim.step();
    const hash = sim.stateHash();
    expect(sim.replaceGraph(buildSpikeGrid())).toBe(0);
    expect(sim.stateHash()).toBe(hash);
  });

  it('quotes without changing anything, and rejects without changing anything', () => {
    const session = new Session(scenario);
    for (let t = 0; t < 30; t++) session.sim.step();
    const hash = session.sim.stateHash();
    expect(session.quote(cut)).toBeLessThan(0);
    expect(() =>
      session.edit([...structuredClone(cut), { op: 'removeRoad', roadId: 'r0' }]),
    ).toThrow(EditFailure);
    expect(session.sim.stateHash()).toBe(hash);
    expect(session.network?.roads).toHaveLength(112);
    expect(session.log).toEqual([]);
  });

  it('blames a road too short for its junctions on the edit that made it so', () => {
    const session = new Session(scenario);
    const edits: Edit[] = [
      { op: 'updateRoad', roadId: 'r5', speedLimitKmh: 40 },
      { op: 'moveNode', nodeId: 'n0_1', position: [65, 60] },
    ];
    expect(() => session.edit(edits)).toThrow(
      expect.objectContaining({ reason: 'road_too_short', editIndex: 1 }),
    );
  });

  it('refuses an edit that leaves a road under 10 m of lane between its junctions', () => {
    // Moving n0_1 to x = 80 leaves r0 4.9 m of lane; to x = 90, 14.9 m.
    const move = (x: number): Edit[] => [{ op: 'moveNode', nodeId: 'n0_1', position: [x, 60] }];
    expect(() => new Session(scenario).edit(move(80))).toThrow(
      expect.objectContaining({ reason: 'road_too_short', editIndex: 0 }),
    );
    expect(() => new Session(scenario).edit(move(90))).not.toThrow();
  });

  it('replays a logged run exactly', () => {
    const live = new Session(scenario);
    const run = (ticks: number) => {
      for (let t = 0; t < ticks; t++) live.sim.step();
    };
    run(50);
    live.edit(structuredClone(cut));
    run(70);
    live.edit([{ op: 'setControl', nodeId: 'n3_3', control: 'roundabout' }]);
    live.edit([{ op: 'setLanes', roadId: 'r40', direction: 'forward', lanes: [{}, {}] }]);
    run(180);
    expect(live.log.map((entry) => entry.tick)).toEqual([50, 120, 120]);
    const again = replay(scenario, live.log, 300);
    expect(again.sim.currentTick).toBe(300);
    expect(again.sim.stateHash()).toBe(live.sim.stateHash());
    expect(again.network).toEqual(live.network);
  });

  it('restarts on the edited map from tick 0', () => {
    const session = new Session(scenario);
    for (let t = 0; t < 20; t++) session.sim.step();
    session.edit(structuredClone(cut));
    const fresh = session.restart();
    expect(fresh.sim.currentTick).toBe(0);
    expect(fresh.network).toEqual(session.network);
    expect(fresh.log).toEqual([]);
    expect(new Session(scenario).restart().laneGraph).toEqual(buildSpikeGrid());
  });

  it('refuses a plan the sim cannot run in quotes and edits alike, and keeps running', () => {
    const session = new Session(scenario);
    for (let t = 0; t < 10; t++) session.sim.step();
    const hash = session.sim.stateHash();
    // The schema allows any number of phases; the sim keeps each connector's phases in 32 bits.
    // r3 runs from n0_1 into n1_1, so the plan passes the network checks and only the count fails.
    const phase = {
      green: [{ fromRoadId: 'r3', movements: ['left' as const, 'through' as const] }],
      greenS: 5,
      amberS: 1,
      allRedS: 1,
    };
    const tooMany: Edit[] = [
      {
        op: 'setControl',
        nodeId: 'n1_1',
        control: 'signal',
        signalPlan: { offsetS: 0, phases: Array.from({ length: 33 }, () => phase) },
      },
    ];
    const reason = {
      reason: 'invalid_control',
      editIndex: 0,
      message: expect.stringContaining('more than 32 phases'),
    };
    expect(() => session.quote(tooMany)).toThrow(expect.objectContaining(reason));
    expect(() => session.edit(structuredClone(tooMany))).toThrow(expect.objectContaining(reason));
    expect(session.sim.stateHash()).toBe(hash);
    session.sim.step();
    expect(session.sim.currentTick).toBe(11);
  });

  it('keeps cars on unchanged roundabout segments in place and removes those on changed ones', () => {
    const session = new Session(spikeGridScenario({ agents: 1000 }));
    session.edit([{ op: 'setControl', nodeId: 'n3_3', control: 'roundabout' }]);
    const onRing = () => {
      const ids = session.laneGraph.lanes.map((lane) => lane.id);
      return [...session.sim.agents.lane].filter((lane) => ids[lane]!.startsWith('n3_3/ring:'))
        .length;
    };
    for (let t = 0; t < 600 && onRing() < 3; t++) session.sim.step();
    expect(onRing()).toBeGreaterThanOrEqual(3);

    const positions = () => {
      const { sim } = session;
      const frame = new Float32Array(sim.agentCount * AGENT_FRAME_STRIDE);
      sim.writeFrame(frame, new Uint8Array(sim.laneCount));
      const ids = session.laneGraph.lanes.map((lane) => lane.id);
      return new Map(
        [...sim.agents.id].map((id, i) => [
          id,
          {
            lane: ids[sim.agents.lane[i]!]!,
            x: frame[i * AGENT_FRAME_STRIDE + 1]!,
            y: frame[i * AGENT_FRAME_STRIDE + 2]!,
          },
        ]),
      );
    };
    const before = positions();
    const road = session.network!.roads.find((r) => r.fromNodeId === 'n3_3')!;
    const outcome = session.edit([{ op: 'removeRoad', roadId: road.id }]);
    const after = positions();
    const survivingIds = new Set(outcome.laneGraph.lanes.map((lane) => lane.id));
    let removedFromRing = 0;
    for (const [id, was] of before) {
      if (!was.lane.startsWith('n3_3/ring:')) continue;
      const now = after.get(id);
      if (!survivingIds.has(was.lane)) {
        expect(now).toBeUndefined();
        removedFromRing++;
      } else {
        expect(now?.lane).toBe(was.lane);
        expect(Math.hypot(now!.x - was.x, now!.y - was.y)).toBeLessThan(1e-3);
      }
    }
    // The segments either side of the removed road's attachments are gone.
    expect(outcome.removedAgents).toBeGreaterThanOrEqual(removedFromRing);
  });
});
