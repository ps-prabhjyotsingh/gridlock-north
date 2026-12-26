import {
  AGENT_FRAME_STRIDE,
  FromWorkerMessageSchema,
  PROTOCOL_VERSION,
  type FromWorkerMessage,
} from '@gridlock/contracts';
import { describe, expect, it } from 'vitest';
import { SimDriver } from '../src/driver';
import { buildSpikeGrid, spikeGridNetwork, spikeGridScenario } from '../src/spike-grid';

function harness() {
  const messages: FromWorkerMessage[] = [];
  let clock = 0;
  const driver = new SimDriver({
    post: (message) => messages.push(message),
    now: () => clock,
  });
  return {
    driver,
    messages,
    advance(ms: number) {
      clock += ms;
      driver.pump();
    },
    ofType<T extends FromWorkerMessage['type']>(type: T) {
      return messages.filter((m): m is Extract<FromWorkerMessage, { type: T }> => m.type === type);
    },
  };
}

const load = {
  type: 'load',
  protocol: PROTOCOL_VERSION,
  scenario: spikeGridScenario({ agents: 200 }),
};

describe('SimDriver', () => {
  it('answers load with ready and a first frame', () => {
    const h = harness();
    h.driver.handle(load);
    // The two loading steps come first (C14); see diagnostics.test.ts.
    const [ready, frame] = h.messages.filter((message) => message.type !== 'loadProgress');
    expect(ready?.type).toBe('ready');
    expect(frame?.type).toBe('frame');
    if (frame?.type !== 'frame') return;
    expect(frame.tick).toBe(0);
    expect(frame.agents.byteLength).toBe(200 * AGENT_FRAME_STRIDE * 4);
    // A12: the game clock (the spike starts at 8:00) and a congestion byte per lane.
    expect(frame.clockS).toBe(8 * 3600);
    const lanes = ready?.type === 'ready' ? ready.laneGraph.lanes.length : -1;
    expect(frame.laneCongestion?.byteLength).toBe(lanes);
    for (const message of h.messages)
      expect(FromWorkerMessageSchema.safeParse(message).success).toBe(true);
  });

  it('runs about 10 ticks per second at 1× and 40 at 4×', () => {
    const h = harness();
    h.driver.handle(load);
    h.advance(0);
    for (let i = 0; i < 60; i++) h.advance(16);
    const at1x = h.ofType('frame').at(-1)!.tick;
    expect(at1x).toBeGreaterThanOrEqual(9);
    expect(at1x).toBeLessThanOrEqual(10);

    h.driver.handle({ type: 'setSpeed', speed: 4 });
    h.advance(0);
    for (let i = 0; i < 60; i++) h.advance(16);
    expect(h.ofType('frame').at(-1)!.tick - at1x).toBeGreaterThanOrEqual(36);
  });

  it('does not tick while paused', () => {
    const h = harness();
    h.driver.handle(load);
    h.driver.handle({ type: 'setSpeed', speed: 0 });
    for (let i = 0; i < 100; i++) h.advance(16);
    expect(h.ofType('frame')).toHaveLength(1);
  });

  it('rewinds to tick 0 with the same state', () => {
    const h = harness();
    h.driver.handle(load);
    h.driver.handle({ type: 'step', ticks: 50 });
    h.driver.handle({ type: 'rewind' });
    const frames = h.ofType('frame');
    expect(frames.at(-1)!.tick).toBe(0);
    expect(new Float32Array(frames.at(-1)!.agents)).toEqual(new Float32Array(frames[0]!.agents));
  });

  it('reports bad messages without crashing', () => {
    const h = harness();
    h.driver.handle({ type: 'launch' });
    h.driver.handle({ type: 'step', ticks: 1 });
    expect(h.ofType('error').map((e) => e.fatal)).toEqual([false, false]);
  });

  it('reports a curated map as not available yet', () => {
    const h = harness();
    h.driver.handle({
      ...load,
      scenario: { ...load.scenario, map: { kind: 'curated', mapId: 'somewhere' } },
    });
    expect(h.ofType('error')[0]?.fatal).toBe(true);
  });

  it('loads a road network map and runs it', () => {
    const h = harness();
    const network = spikeGridNetwork({ columns: 3, rows: 3, blockLengthM: 120 });
    h.driver.handle({ ...load, scenario: { ...load.scenario, map: { kind: 'network', network } } });
    const [ready] = h.ofType('ready');
    expect(ready?.laneGraph.roads).toHaveLength(network.roads.length);
    expect(ready?.agentCount).toBeGreaterThan(0);
    h.driver.handle({ type: 'step', ticks: 20 });
    expect(h.ofType('frame').at(-1)?.tick).toBe(20);
    expect(h.ofType('error')).toHaveLength(0);
  });

  it('loads trip demand, warms up through the hour before the start, and runs it', () => {
    const h = harness();
    const network = spikeGridNetwork();
    const square = (x: number, y: number): [number, number][] => [
      [x - 40, y - 40],
      [x + 40, y - 40],
      [x + 40, y + 40],
      [x - 40, y + 40],
    ];
    network.zones = [
      { id: 'homes', landUse: 'residential', polygon: square(150, 150), population: 3000, jobs: 0 },
      { id: 'shops', landUse: 'commercial', polygon: square(690, 690), population: 0, jobs: 1000 },
    ];
    h.driver.handle({
      ...load,
      scenario: {
        ...load.scenario,
        map: { kind: 'network', network },
        startTimeS: 7 * 3600,
        clockScale: 15,
        demand: {
          kind: 'trips',
          flows: [
            {
              purpose: 'errand',
              from: { landUses: ['residential'], size: 'population' },
              to: { landUses: ['commercial'], size: 'jobs' },
              tripsPerDay: 10,
              profile: [
                [6 * 3600, 1],
                [17 * 3600, 1],
              ],
              decayM: 1000,
            },
          ],
        },
      },
    });
    expect(h.ofType('error')).toHaveLength(0);
    // A game hour at 15× is 240 s: 2,400 ticks, run before the first frame.
    const [frame] = h.ofType('frame');
    expect(frame?.tick).toBe(2400);
    expect(frame?.clockS).toBe(7 * 3600);
    expect(frame?.agentCount).toBeGreaterThan(0);
    h.driver.handle({ type: 'step', ticks: 100 });
    // 10 sim seconds at 15× is 150 s on the clock.
    expect(h.ofType('frame').at(-1)).toMatchObject({ tick: 2500, clockS: 7 * 3600 + 150 });
  });

  it('sends the editable network with ready for spike and network maps', () => {
    const h = harness();
    h.driver.handle(load);
    expect(h.ofType('ready')[0]?.network?.roads).toHaveLength(112);
  });

  it('quotes an edit, then applies it with mapChanged and a fresh frame', () => {
    const h = harness();
    h.driver.handle(load);
    h.driver.handle({ type: 'step', ticks: 30 });
    // Pull the north-west corner in: both its roads get shorter, which refunds.
    const edits = [{ op: 'moveNode', nodeId: 'n0_0', position: [70, 70] }];
    h.driver.handle({ type: 'quote', requestId: 'q1', edits });
    h.driver.handle({ type: 'edit', requestId: 'e1', edits });
    const [quoted] = h.ofType('quoted');
    const [changed] = h.ofType('mapChanged');
    expect(quoted?.cost).toBeLessThan(0);
    expect(changed).toMatchObject({ requestId: 'e1', tick: 30, cost: quoted?.cost });
    expect(changed?.inverse).toEqual([{ op: 'moveNode', nodeId: 'n0_0', position: [60, 60] }]);
    expect(changed?.network.nodes.find((n) => n.id === 'n0_0')?.position).toEqual([70, 70]);
    expect(h.messages.at(-1)?.type).toBe('frame');
    for (const message of h.messages)
      expect(FromWorkerMessageSchema.safeParse(message).success).toBe(true);
  });

  it('rejects a batch with its reason and failing edit, and changes nothing', () => {
    const h = harness();
    h.driver.handle(load);
    h.driver.handle({
      type: 'edit',
      requestId: 'e1',
      edits: [
        { op: 'moveNode', nodeId: 'n0_0', position: [70, 70] },
        { op: 'removeRoad', roadId: 'nope' },
      ],
    });
    expect(h.ofType('editRejected')[0]).toMatchObject({
      requestId: 'e1',
      reason: 'unknown_id',
      editIndex: 1,
    });
    h.driver.handle({ type: 'rewind' });
    const [, again] = h.ofType('ready');
    expect(again?.network?.nodes.find((n) => n.id === 'n0_0')?.position).toEqual([60, 60]);
  });

  it('refuses edits and quotes on maps without a road network', () => {
    const h = harness();
    const inline = { kind: 'inline', laneGraph: buildSpikeGrid() } as const;
    h.driver.handle({ ...load, scenario: { ...load.scenario, map: inline } });
    expect(h.ofType('ready')[0]?.network).toBeUndefined();
    const edits = [{ op: 'moveNode', nodeId: 'n0_0', position: [10, 10] }];
    h.driver.handle({ type: 'edit', requestId: 'e1', edits });
    h.driver.handle({ type: 'quote', requestId: 'q1', edits });
    const rejected = h.ofType('editRejected');
    expect(rejected.map((m) => [m.requestId, m.reason])).toEqual([
      ['e1', 'no_network'],
      ['q1', 'no_network'],
    ]);
  });

  it('rewinds onto the edited map, from tick 0', () => {
    const h = harness();
    h.driver.handle(load);
    h.driver.handle({ type: 'step', ticks: 10 });
    h.driver.handle({ type: 'edit', requestId: 'e1', edits: [{ op: 'removeRoad', roadId: 'r0' }] });
    h.driver.handle({ type: 'rewind' });
    const ready = h.ofType('ready').at(-1)!;
    expect(ready.network?.roads.some((r) => r.id === 'r0')).toBe(false);
    expect(ready.laneGraph.roads).toHaveLength(111);
    expect(h.ofType('frame').at(-1)?.tick).toBe(0);
  });
});
