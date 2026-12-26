import { ChaosType, IncidentEventSchema } from '@gridlock/contracts';
import { Simulation, buildLaneGraph, g1TownNetwork } from '@gridlock/sim';
import { expect, it } from 'vitest';
import { incidentsGoingOn, logIncidents, type Incident } from '../src/editor/incident-log';

// The sim and the incident log together (Codex, !134): Gus stays alarmed
// while an incident goes on, and an incident goes on until its all-clear,
// so every crash and breakdown the sim reports must end with one. Here the
// hard cases: a call still waiting behind the yard's two trucks when an edit
// takes its road, and a breakdown just past a junction.

it('ends every incident, so Gus is calm again once the tow trucks are done (A19)', () => {
  const network = g1TownNetwork();
  const town = buildLaneGraph(network);
  const breakdowns = { share: 1, weights: [0, 0, 0, 0, 0, 0, 1] };
  expect(breakdowns.weights[ChaosType.breakdown]).toBe(1);
  const sim = new Simulation(town, 7, 0, { chaos: breakdowns });
  const roads = town.lanes.filter((l) => l.kind === 'driving' && l.successorIds.length > 0);
  const [a, b, c] = [roads[20]!, roads[60]!, roads[100]!];
  sim.addAgent(a.id, 60, { v: 0, breaksDownAt: 1 });
  sim.addAgent(b.id, 2, { v: 0, breaksDownAt: 1 });
  sim.addAgent(c.id, 60, { v: 0, breaksDownAt: 1 });
  let log: Incident[] = [];
  const take = () => {
    const events = sim.takeIncidents();
    for (const event of events) IncidentEventSchema.parse(event);
    log = logIncidents(log, events, {
      clockS: sim.currentTick / 10,
      tick: sim.currentTick,
      clockScale: 1,
    });
  };
  for (let t = 0; t < 3; t++) {
    sim.step();
    take();
  }
  expect(incidentsGoingOn(log)).toBe(3);
  // The third call waits for a truck; an edit takes its road.
  sim.replaceGraph(
    buildLaneGraph({ ...network, roads: network.roads.filter((r) => r.id !== c.roadId) }),
  );
  take();
  expect(incidentsGoingOn(log)).toBe(2);
  for (let t = 0; t < 20000 && incidentsGoingOn(log) > 0; t++) {
    sim.step();
    take();
  }
  expect(incidentsGoingOn(log)).toBe(0);
  // Each ended once.
  for (const incident of log) {
    expect(incident.events.filter((e) => e.event.kind === 'cleared')).toHaveLength(1);
  }
});
