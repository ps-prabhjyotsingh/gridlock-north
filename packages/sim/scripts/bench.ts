/**
 * Headless benchmark (A13; decided 2026-11-01): M1's real workload, rush-hour
 * trips on a 1.5 × 1.5 km version of the G1 town, dense enough (225 people a
 * block, busyness 4) for about 1,000 cars at the peak. It times every tick
 * and frame through the busiest hour, 8:30 to 9:30, against the budget at 4×.
 * Run with `pnpm --filter @gridlock/sim bench`.
 */
import { AGENT_FRAME_STRIDE } from '@gridlock/contracts';
import { Session, g1TownScenario } from '../src/index';

/** At 4× speed the worker runs 40 ticks a second, so tick + frame must fit in 25 ms. */
const BUDGET_MS = 1000 / 40;
const FROM_S = 8.5 * 3600;
const TO_S = 9.5 * 3600;

function percentile(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]!;
}
const average = (values: number[]): number => values.reduce((sum, x) => sum + x, 0) / values.length;

// No chaos drivers (a scenario with no share gets Normal's 6% since A19), so
// timings compare with earlier runs and with the app's ?bench=1.
const session = new Session({
  ...g1TownScenario({ sizeM: 1500, peoplePerBlock: 225, busyness: 4 }),
  chaos: { share: 0 },
});
const { sim } = session;
while (session.clockS < FROM_S) session.step();

const stepMs: number[] = [];
const frameMs: number[] = [];
const cars: number[] = [];
while (session.clockS < TO_S) {
  let started = performance.now();
  session.step();
  stepMs.push(performance.now() - started);
  cars.push(sim.agentCount);
  // The worker posts about one frame for every tick it runs.
  const agents = new Float32Array(sim.agentCount * AGENT_FRAME_STRIDE);
  started = performance.now();
  sim.writeFrame(agents, new Uint8Array(sim.laneCount), new Uint8Array(sim.laneCount));
  frameMs.push(performance.now() - started);
}

stepMs.sort((a, b) => a - b);
frameMs.sort((a, b) => a - b);
const speeds = Array.from(sim.agents.v);
const trips = session.demand!.trips;

const rows: [string, string][] = [
  ['Map', '1.5 × 1.5 km G1 town, rush hour'],
  ['Lanes', String(sim.laneCount)],
  ['Cars, 8:30–9:30', `${Math.min(...cars)}–${Math.max(...cars)} (average ${average(cars) | 0})`],
  ['Trips arrived', String(trips.filter((trip) => trip.status === 'arrived').length)],
  ['Ticks measured', String(stepMs.length)],
  ['Tick avg', `${average(stepMs).toFixed(3)} ms`],
  ['Tick p99', `${percentile(stepMs, 99).toFixed(3)} ms`],
  ['Tick max', `${stepMs[stepMs.length - 1]!.toFixed(3)} ms`],
  ['Frame write avg', `${average(frameMs).toFixed(3)} ms`],
  ['Average speed at 9:30', `${(average(speeds) * 3.6) | 0} km/h`],
  ['Budget per tick at 4×', `${BUDGET_MS} ms`],
];
for (const [label, value] of rows) console.log(`${label.padEnd(24)} ${value}`);

const worst = percentile(stepMs, 99) + average(frameMs);
console.log(worst < BUDGET_MS ? 'Within budget.' : 'Over budget: profile before G1.');
