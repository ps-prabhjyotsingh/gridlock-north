import {
  AGENT_FRAME_STRIDE,
  AgentFlag,
  AgentKind,
  ChaosType,
  IncidentEventSchema,
  type IncidentEvent,
  type LaneGraph,
} from '@gridlock/contracts';
import { describe, expect, it } from 'vitest';
import type { ChaosSettings } from '../src/chaos';
import { g1TownNetwork } from '../src/g1-town';
import { buildLaneGraph } from '../src/network-graph';
import { keyedRandom, mix } from '../src/prng';
import {
  CREW_SEED_SALT,
  CREW_SHARE,
  CREW_WORK_GAME_S,
  ON_SCENE_RANGE_M,
  TOW_WORK_GAME_S,
} from '../src/responders';
import { Simulation } from '../src/simulation';
import { buildSpikeGrid } from '../src/spike-grid';
import { zoneCentre } from '../src/zones';

// Tow trucks and road crews (A19, decision 32).

const spike = buildSpikeGrid();

function only(type: number): ChaosSettings {
  return { share: 1, weights: [0, 1, 1, 1, 1, 1, 1].map((_, k) => (k === type ? 1 : 0)) };
}

interface Seen {
  id: number;
  x: number;
  y: number;
  speed: number;
  kind: number;
  flags: number;
}

function frame(sim: Simulation): Seen[] {
  const out = new Float32Array(sim.agentCount * AGENT_FRAME_STRIDE);
  sim.writeFrame(out, new Uint8Array(sim.laneCount));
  return Array.from({ length: sim.agentCount }, (_, i) => {
    const o = i * AGENT_FRAME_STRIDE;
    return {
      id: out[o]!,
      x: out[o + 1]!,
      y: out[o + 2]!,
      speed: out[o + 4]!,
      kind: out[o + 5]!,
      flags: out[o + 6]!,
    };
  });
}

/** Run `sim` for up to `ticks`, collecting its incident events (every one checked against C8), until `done` says so. */
function run(
  sim: Simulation,
  ticks: number,
  each?: (events: IncidentEvent[]) => boolean | void,
): IncidentEvent[] {
  const events: IncidentEvent[] = [];
  for (let t = 0; t < ticks; t++) {
    sim.step();
    const now = sim.takeIncidents();
    for (const event of now) IncidentEventSchema.parse(event);
    events.push(...now);
    if (each?.(events)) break;
  }
  return events;
}

/** A road lane in the middle of the spike grid, away from its edge. */
function middleRoad(graph: LaneGraph): LaneGraph['lanes'][number] {
  const { maxX, maxY } = graph.bounds;
  return graph.lanes
    .filter((lane) => lane.kind === 'driving' && lane.successorIds.length > 0)
    .map((lane) => {
      const [x, y] = lane.points[0]!;
      return { lane, d: Math.hypot(x - maxX / 2, y - maxY / 2) };
    })
    .sort((a, b) => a.d - b.d)[0]!.lane;
}

const SLOW = 300_000;

describe('tow trucks (A19)', { timeout: SLOW }, () => {
  it('come for a breakdown from the map edge, stop behind it, work 2 game minutes with lights on, and take it away', () => {
    const sim = new Simulation(spike, 7, 0, { chaos: only(ChaosType.breakdown) });
    const road = middleRoad(spike);
    const car = sim.addAgent(road.id, 80, { v: 0, breaksDownAt: 1 });
    let truck = -1;
    let atWork: Seen | undefined;
    let towing = false;
    let gone = -1;
    const events = run(sim, 6000, (events) => {
      const call = events.find((e) => e.kind === 'call');
      if (call && truck < 0) {
        truck = call.agentIds[0]!;
        // On the road at once, as a tow truck, from the outer ring of junctions.
        const seen = frame(sim).find((a) => a.id === truck)!;
        expect(seen.kind).toBe(AgentKind.towTruck);
        const { maxX, maxY } = spike.bounds;
        const inset = Math.min(seen.x, maxX - seen.x, seen.y, maxY - seen.y);
        expect(inset).toBeLessThan(80);
      }
      const seen = frame(sim).find((a) => a.id === truck);
      if (events.at(-1)?.kind === 'on_scene') atWork = seen;
      if (seen && seen.flags & AgentFlag.towing) towing = true;
      if (truck >= 0 && !seen && gone < 0) gone = sim.currentTick;
      return gone >= 0;
    });
    expect(events.map((e) => e.kind)).toEqual(['breakdown', 'call', 'on_scene', 'cleared']);
    const [breakdown, call, onScene, cleared] = events as [
      IncidentEvent,
      IncidentEvent,
      IncidentEvent,
      IncidentEvent,
    ];
    for (const event of [call, onScene, cleared]) {
      expect(event.incidentId).toBe(breakdown.id);
      expect(event.responder).toBe('tow_truck');
      expect(event.agentIds).toEqual([truck]);
      expect(event.cause).toBe('mechanical_failure');
    }
    // Stopped behind the car with its lights on; the response time counts from the call.
    expect(atWork!.speed).toBeLessThan(0.1);
    expect(atWork!.flags & AgentFlag.lights).not.toBe(0);
    expect(onScene.responseS).toBeCloseTo((onScene.tick - breakdown.tick) / 10, 1);
    expect(onScene.laneIds).toContain(road.id);
    // The spike's clock runs at sim speed: 2 game minutes are 1,200 ticks.
    expect(cleared.tick - onScene.tick).toBe(TOW_WORK_GAME_S * 10);
    // The car leaves with it, which then drives off with it and leaves the map.
    expect(Array.from(sim.agents.id)).not.toContain(car);
    expect(towing).toBe(true);
    expect(gone).toBeGreaterThan(cleared.tick);
  });

  it('stop behind the car, in its lane or the one beside it', () => {
    const sim = new Simulation(spike, 7, 0, { chaos: only(ChaosType.breakdown) });
    const road = middleRoad(spike);
    sim.addAgent(road.id, 80, { v: 0, breaksDownAt: 1 });
    let checked = false;
    run(sim, 6000, (events) => {
      if (events.at(-1)?.kind !== 'on_scene') return false;
      const truck = events.at(-1)!.agentIds[0]!;
      const k = Array.from(sim.agents.id).indexOf(truck);
      const lane = spike.lanes[sim.agents.lane[k]!]!;
      expect(lane.roadId).toBe(road.roadId);
      const behind = 80 - 4.5 - sim.agents.s[k]!;
      expect(behind).toBeGreaterThan(0);
      expect(behind).toBeLessThan(ON_SCENE_RANGE_M + 2);
      checked = true;
      return true;
    });
    expect(checked).toBe(true);
  });

  it('come from the tow yard where the map has one: Mill Street Towing in the G1 town', () => {
    const network = g1TownNetwork();
    const depot = network.zones.find((zone) => zone.landUse === 'depot')!;
    expect(depot).toMatchObject({ name: 'Mill Street Towing', population: 0, jobs: 0 });
    // After every block's zone, so the trips' zones keep their numbers.
    expect(network.zones.at(-1)).toBe(depot);
    const town = buildLaneGraph(network);
    const sim = new Simulation(town, 7, 0, { chaos: only(ChaosType.breakdown) });
    sim.addAgent(middleRoad(town).id, 60, { v: 0, breaksDownAt: 1 });
    const events = run(sim, 100, (events) => events.some((e) => e.kind === 'call'));
    const truck = events.find((e) => e.kind === 'call')!.agentIds[0]!;
    const seen = frame(sim).find((a) => a.id === truck)!;
    const [cx, cy] = zoneCentre(depot);
    expect(Math.hypot(seen.x - cx, seen.y - cy)).toBeLessThan(90);
  });

  it('come two at a time from a yard: a third call waits for a truck to come back', () => {
    const sim = new Simulation(spike, 7, 0, { chaos: only(ChaosType.breakdown) });
    const roads = spike.lanes.filter((l) => l.kind === 'driving' && l.successorIds.length > 0);
    for (const lane of [roads[10]!, roads[40]!, roads[70]!]) {
      sim.addAgent(lane.id, 80, { v: 0, breaksDownAt: 1 });
    }
    // Trucks on the road now, and those that have been and gone.
    const seen = new Set<number>();
    const left = new Set<number>();
    let mostOut = 0;
    let thirdOutAfterOneLeft = false;
    const events = run(sim, 20000, () => {
      const trucks = frame(sim)
        .filter((a) => a.kind === AgentKind.towTruck)
        .map((a) => a.id);
      for (const truck of trucks) {
        if (!seen.has(truck) && seen.size === 2) thirdOutAfterOneLeft = left.size > 0;
        seen.add(truck);
      }
      for (const truck of seen) if (!trucks.includes(truck)) left.add(truck);
      mostOut = Math.max(mostOut, trucks.length);
      return left.size === 3;
    });
    expect(mostOut).toBe(2);
    expect(thirdOutAfterOneLeft).toBe(true);
    expect(left.size).toBe(3);
    // All three were called at once, each naming its truck; the third's
    // response time counts from its call, the wait for a truck included
    // (Codex, !133: the event and the figure share their start).
    const calls = events.filter((e) => e.kind === 'call');
    expect(calls).toHaveLength(3);
    expect(new Set(calls.map((e) => e.tick)).size).toBe(1);
    for (const onScene of events.filter((e) => e.kind === 'on_scene')) {
      const call = calls.find((e) => e.incidentId === onScene.incidentId)!;
      expect(onScene.agentIds).toEqual(call.agentIds);
      expect(onScene.responseS).toBeCloseTo((onScene.tick - call.tick) / 10, 1);
    }
  });

  it('reach a breakdown just past a junction, from the road into it (Codex, !133)', () => {
    const sim = new Simulation(spike, 7, 0, { chaos: only(ChaosType.breakdown) });
    sim.addAgent(middleRoad(spike).id, 2, { v: 0, breaksDownAt: 1 });
    const events = run(sim, 20000, (events) => events.some((e) => e.kind === 'cleared'));
    expect(events.map((e) => e.kind)).toEqual(['breakdown', 'call', 'on_scene', 'cleared']);
  });

  it('clear a call still waiting for a truck when an edit takes its road (Codex, !133)', () => {
    const network = g1TownNetwork();
    const town = buildLaneGraph(network);
    const sim = new Simulation(town, 7, 0, { chaos: only(ChaosType.breakdown) });
    const roads = town.lanes.filter((l) => l.kind === 'driving' && l.successorIds.length > 0);
    const [a, b, c] = [roads[20]!, roads[60]!, roads[100]!];
    for (const lane of [a, b, c]) sim.addAgent(lane.id, 60, { v: 0, breaksDownAt: 1 });
    run(sim, 3);
    // Two trucks are out; the third call waits. Its road goes.
    const trucks = () => frame(sim).filter((x) => x.kind === AgentKind.towTruck).length;
    expect(trucks()).toBe(2);
    sim.replaceGraph(
      buildLaneGraph({ ...network, roads: network.roads.filter((r) => r.id !== c.roadId) }),
    );
    const after = sim.takeIncidents();
    expect(after.map((e) => `${e.kind}:${e.responder}`)).toEqual(['cleared:tow_truck']);
    IncidentEventSchema.parse(after[0]);
    expect(trucks()).toBe(2);
  });

  it('bring a road crew after about one crash in three, never after a breakdown', () => {
    // 300 cars: with 1,000 the spike grid locks up and the trucks can't get through.
    const sim = new Simulation(spike, 42, 300, { chaos: only(ChaosType.redLightRunner) });
    const events = run(sim, 20000);
    const byIncident = new Map<number, IncidentEvent[]>();
    for (const event of events) {
      const list = byIncident.get(event.incidentId) ?? [];
      list.push(event);
      byIncident.set(event.incidentId, list);
    }
    let crews = 0;
    let finished = 0;
    for (const [incident, list] of byIncident) {
      if (list[0]!.kind !== 'crash') continue;
      const crewDue = keyedRandom(mix(42 ^ CREW_SEED_SALT, incident), 0) < CREW_SHARE;
      const kinds = list.map((e) => `${e.kind}${e.responder ? `:${e.responder}` : ''}`);
      const done = list.at(-1)!.kind === 'cleared';
      if (!done) continue;
      finished++;
      if (crewDue) {
        crews++;
        expect(kinds).toEqual([
          'crash',
          'call:tow_truck',
          'on_scene:tow_truck',
          'call:road_crew',
          'on_scene:road_crew',
          'cleared:road_crew',
        ]);
        const crewOn = list[4]!;
        // The crew closes one lane, for 5 game minutes.
        expect(crewOn.laneIds).toHaveLength(1);
        expect(list[5]!.tick - crewOn.tick).toBe(CREW_WORK_GAME_S * 10);
        expect(list[3]!.tick - list[2]!.tick).toBeGreaterThanOrEqual(TOW_WORK_GAME_S * 10);
      } else {
        expect(kinds).toEqual([
          'crash',
          'call:tow_truck',
          'on_scene:tow_truck',
          'cleared:tow_truck',
        ]);
      }
    }
    expect(finished).toBeGreaterThan(5);
    expect(crews).toBeGreaterThan(0);
    expect(crews).toBeLessThan(finished);

    const broken = new Simulation(spike, 42, 300, { chaos: only(ChaosType.breakdown) });
    const calls = run(broken, 6000).filter((e) => e.kind === 'call');
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((e) => e.responder === 'tow_truck')).toBe(true);
  });

  it('turn back when an edit takes the road the breakdown was on', () => {
    const network = g1TownNetwork();
    const town = buildLaneGraph(network);
    const sim = new Simulation(town, 7, 0, { chaos: only(ChaosType.breakdown) });
    const road = middleRoad(town);
    sim.addAgent(road.id, 60, { v: 0, breaksDownAt: 1 });
    const before = run(sim, 100, (events) => events.some((e) => e.kind === 'call'));
    const truck = before.find((e) => e.kind === 'call')!.agentIds[0]!;
    // The edit removes the road, and the broken-down car with it.
    sim.replaceGraph(
      buildLaneGraph({ ...network, roads: network.roads.filter((r) => r.id !== road.roadId) }),
    );
    const after = sim.takeIncidents();
    expect(after.map((e) => `${e.kind}:${e.responder}`)).toEqual(['cleared:tow_truck']);
    expect(after[0]!.agentIds).toEqual([truck]);
    const k = Array.from(sim.agents.id).indexOf(truck);
    expect(sim.inspectAgent(truck)).toMatchObject({ activity: 'returning' });
    expect(k).toBeGreaterThanOrEqual(0);
  });

  it('say what they are doing when tapped', () => {
    const sim = new Simulation(spike, 7, 0, { chaos: only(ChaosType.breakdown) });
    sim.addAgent(middleRoad(spike).id, 80, { v: 0, breaksDownAt: 1 });
    const activities = new Set<string>();
    let truck = -1;
    run(sim, 6000, (events) => {
      const call = events.find((e) => e.kind === 'call');
      if (!call) return false;
      truck = call.agentIds[0]!;
      const insight = sim.inspectAgent(truck);
      if (!insight) return true;
      activities.add(insight.activity);
      expect(insight.incidentId).toBe(call.incidentId);
      expect(insight.trip).toBe(-1);
      return false;
    });
    expect([...activities]).toEqual(['responding', 'on_scene', 'towing']);
  });

  it('leave a breakdown no truck can reach on its own after 2 game minutes, as before, and say so', () => {
    // A road on its own in the corner of the G1 town, joined to nothing: the
    // tow yard has no way there.
    const network = g1TownNetwork();
    const island = buildLaneGraph({
      ...network,
      nodes: [
        ...network.nodes,
        { id: 'island_a', position: [8, 8], control: 'none' },
        { id: 'island_b', position: [8, 38], control: 'none' },
      ],
      roads: [
        ...network.roads,
        {
          id: 'island',
          class: 'local',
          speedLimitKmh: 40,
          fromNodeId: 'island_a',
          toNodeId: 'island_b',
          laneWidthM: 3.5,
          forward: [{}],
          backward: [{}],
        },
      ],
    });
    const lane = island.lanes.find((l) => l.roadId === 'island' && l.kind === 'driving')!;
    const sim = new Simulation(island, 7, 0, { chaos: only(ChaosType.breakdown) });
    const car = sim.addAgent(lane.id, 15, { v: 0, breaksDownAt: 1 });
    const events = run(sim, 2000, (events) => events.some((e) => e.kind === 'cleared'));
    expect(events.map((e) => e.kind)).toEqual(['breakdown', 'call', 'cleared']);
    const [breakdown, call, cleared] = events as [IncidentEvent, IncidentEvent, IncidentEvent];
    // The clock runs at sim speed here: 2 game minutes are 1,200 ticks.
    expect(cleared.tick - breakdown.tick).toBeGreaterThanOrEqual(1200);
    // The all-clear names the truck that was called and never had to come,
    // never the wreck (Codex, !133: C8 names the responder).
    expect(cleared).toMatchObject({ incidentId: breakdown.id, agentIds: call.agentIds });
    expect(cleared.agentIds).not.toContain(car);
    expect(Array.from(sim.agents.id)).not.toContain(car);
    expect(Array.from(sim.agents.id)).not.toContain(call.agentIds[0]);
  });

  it('play out the same every time from the same seed', () => {
    const once = () =>
      run(new Simulation(spike, 42, 1000, { chaos: only(ChaosType.redLightRunner) }), 4000);
    expect(once()).toEqual(once());
  });
});
