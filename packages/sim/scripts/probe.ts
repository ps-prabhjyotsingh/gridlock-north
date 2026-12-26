/**
 * Long-run contact and lockup probe. Unit tests and two reviews once passed
 * while crossing cars could still drive through each other (A8); runs like
 * this found it. Run it on several seeds and maps after any change to
 * junctions, lane changes or routing:
 *
 *   pnpm --filter @gridlock/sim probe [town|bench|spike|lot] [--seeds 1,2,3,4,5]
 *     [--busyness n] [--agents n] [--minutes n] [--edits batches.json] [--chaos share]
 *   pnpm --filter @gridlock/sim probe --network map.json [--busyness n | --agents n] …
 *
 * - town: the 1 × 1 km G1 town, 7:00–9:30 on the default weekday demand
 *   (busyness 3, the live demo's).
 * - bench: the 1.5 × 1.5 km benchmark town (225 people a block, busyness 4,
 *   about 1,000 cars at the peak).
 * - spike: the spike grid's fixed fleet (500 cars) for 90 sim minutes, the
 *   length that showed lockups.
 * - lot: the blank lot (B16's start), 7:00–9:30 at busyness 3; use it with
 *   `--edits` to probe a town built on it.
 * - `--network`: a map file from `tools/osm-import/maps`, 7:00–9:30 on
 *   the default weekday demand (busyness 1: a real town's traffic). With
 *   `--agents`, a fixed fleet driving at random instead, as on the spike
 *   grid. Give the file's absolute path, or one relative to `packages/sim`.
 *
 * A contact is two cars whose drawn centres come within 2.5 m: their bodies
 * overlap. A lockup shows as a low average speed and cars stopped for 5 sim
 * minutes or more. Trips runs start after the worker's warm-up hour. Exits
 * with code 1 if any seed had a contact or a refused edit.
 *
 * Runs are chaos-free unless `--chaos` names a share of chaos drivers (A16;
 * scenarios that name none get Normal's 6% since A19). With chaos, a crash
 * is not a contact (wrecks touch by definition), and the probe reports the
 * incidents, the tow trucks and road crews that answered them (A19), their
 * response times, and any still open when the run ends.
 *
 * `--edits` probes a town as players edit it: a JSON array of C2 edit
 * batches, applied in order through `Session.edit` when the run starts (after
 * the warm-up). An entry may instead be `{ "atClockS": 28800, "edits": [...] }`
 * to apply it mid-run, at that game-clock time (8:00 here), with cars on the
 * roads. Editor tools build the batches, so scripts in apps/web can write
 * them with the tools' own code.
 */
import { readFileSync } from 'node:fs';
import {
  AGENT_FRAME_STRIDE,
  AgentFlag,
  EditBatchSchema,
  SIM_TICK_HZ,
  RoadNetworkSchema,
  type Edit,
  type RoadNetwork,
  type Scenario,
} from '@gridlock/contracts';
import {
  EditFailure,
  Session,
  blankLotScenario,
  g1TownScenario,
  spikeGridScenario,
} from '../src/index';

const CONTACT_M = 2.5;
const STUCK_TICKS = 5 * 60 * SIM_TICK_HZ;
const SPEED_WINDOW_TICKS = 10 * 60 * SIM_TICK_HZ;
const SHOWN_EPISODES = 5;

type MapName = 'town' | 'bench' | 'spike' | 'lot' | 'network';
interface Options {
  map: MapName;
  /** The `network` map's roads. */
  network?: RoadNetwork;
  seeds: number[];
  busyness?: number;
  agents?: number;
  minutes?: number;
  edits: TimedBatch[];
  /** Share of chaos drivers; 0 (none) by default. */
  chaos: number;
}

interface TimedBatch {
  /** Game-clock seconds to apply the batch at; the run's start when left out. */
  atClockS?: number;
  edits: Edit[];
}

function loadEdits(path: string): TimedBatch[] {
  const entries: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(entries)) throw new Error(`${path} must hold a JSON array of edit batches`);
  return entries.map((entry: unknown) => {
    if (Array.isArray(entry)) return { edits: EditBatchSchema.parse(entry) };
    const { atClockS, edits } = entry as { atClockS?: unknown; edits?: unknown };
    if (typeof atClockS !== 'number') throw new Error(`An edit entry's atClockS must be a number`);
    return { atClockS, edits: EditBatchSchema.parse(edits) };
  });
}

function parse(args: string[]): Options {
  const options: Options = { map: 'town', seeds: [1, 2, 3, 4, 5], edits: [], chaos: 0 };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    const value = args[i + 1];
    if (arg === 'town' || arg === 'bench' || arg === 'spike' || arg === 'lot') options.map = arg;
    else if (arg === '--seeds' && value) options.seeds = value.split(',').map(Number);
    else if (arg === '--network' && value) {
      const file = JSON.parse(readFileSync(value, 'utf8')) as { network: unknown };
      options.map = 'network';
      options.network = RoadNetworkSchema.parse(file.network);
    } else if (arg === '--busyness' && value) options.busyness = Number(value);
    else if (arg === '--agents' && value) options.agents = Number(value);
    else if (arg === '--minutes' && value) options.minutes = Number(value);
    else if (arg === '--edits' && value) options.edits = loadEdits(value);
    else if (arg === '--chaos' && value) options.chaos = Number(value);
    else if (arg !== '--') throw new Error(`Unknown argument "${arg}"`);
    if (arg.startsWith('--')) i++;
  }
  return options;
}

function scenarioFor(options: Options, seed: number): Scenario {
  return { ...mapScenario(options, seed), chaos: { share: options.chaos } };
}

function mapScenario(options: Options, seed: number): Scenario {
  switch (options.map) {
    case 'town':
      return g1TownScenario({ seed, busyness: options.busyness ?? 3 });
    case 'bench':
      return g1TownScenario({
        seed,
        sizeM: 1500,
        peoplePerBlock: 225,
        busyness: options.busyness ?? 4,
      });
    case 'spike':
      return spikeGridScenario({ seed, agents: options.agents ?? 500 });
    case 'network':
      return {
        ...(options.agents === undefined
          ? g1TownScenario({ seed, busyness: options.busyness ?? 1 })
          : spikeGridScenario({ seed, agents: options.agents })),
        map: { kind: 'network', network: options.network! },
      };
    case 'lot':
      return blankLotScenario({ seed, busyness: options.busyness ?? 3 });
  }
}

interface Episode {
  tick: number;
  ids: [number, number];
  at: [number, number];
  distance: number;
}

function run(scenario: Scenario, minutes: number | undefined, batches: readonly TimedBatch[]) {
  const session = new Session(scenario);
  const { sim } = session;
  const due = batches
    .map((batch, index) => ({ ...batch, index, atClockS: batch.atClockS ?? -Infinity }))
    .sort((a, b) => a.atClockS - b.atClockS || a.index - b.index);
  const refused: string[] = [];
  let removedAgents = 0;
  const applyDue = () => {
    while (due.length > 0 && due[0]!.atClockS <= session.clockS) {
      const batch = due.shift()!;
      try {
        removedAgents += session.edit(structuredClone(batch.edits)).removedAgents;
      } catch (error) {
        if (!(error instanceof EditFailure)) throw error;
        refused.push(
          `batch ${batch.index} edit ${error.editIndex}: ${error.reason} (${error.message})`,
        );
      }
    }
  };
  applyDue();
  const endClockS =
    minutes === undefined && scenario.durationS !== undefined
      ? scenario.startTimeS + scenario.durationS
      : Infinity;
  const endTick = sim.currentTick + Math.round((minutes ?? 90) * 60 * SIM_TICK_HZ);

  const episodes: Episode[] = [];
  let episodeCount = 0;
  let closest = Infinity;
  let close = new Set<string>();
  let stopped = new Map<number, number>();
  const speedSamples: number[] = [];
  const cells = new Map<number, number[]>();
  let agents = new Float32Array(0);
  let peak = 0;
  // Incidents and their responders (A19): by incident, its first kind and what answered it.
  const incidents = new Map<number, { kind: string; cleared: boolean }>();
  const responses: number[] = [];
  let towCalls = 0;
  let crewCalls = 0;

  while (endClockS === Infinity ? sim.currentTick < endTick : session.clockS < endClockS) {
    session.step();
    applyDue();
    for (const event of sim.takeIncidents()) {
      if (event.kind === 'near_miss') continue;
      if (event.id === event.incidentId) {
        incidents.set(event.incidentId, { kind: event.kind, cleared: false });
      }
      if (event.kind === 'call' && event.responder === 'tow_truck') towCalls++;
      if (event.kind === 'call' && event.responder === 'road_crew') crewCalls++;
      if (event.kind === 'on_scene' && event.responder === 'tow_truck') {
        responses.push(event.responseS!);
      }
      if (event.kind === 'cleared') incidents.get(event.incidentId)!.cleared = true;
    }
    const count = sim.agentCount;
    peak = Math.max(peak, count);
    if (agents.length < count * AGENT_FRAME_STRIDE)
      agents = new Float32Array(count * AGENT_FRAME_STRIDE * 2);
    sim.writeFrame(agents, new Uint8Array(sim.laneCount));

    // Close pairs through a grid of 2.5 m cells: only neighbouring cells can hold one.
    cells.clear();
    const now = new Set<string>();
    // Stopped ticks per car on the road this tick; cars that arrived drop out.
    const stillStopped = new Map<number, number>();
    let speedSum = 0;
    for (let i = 0; i < count; i++) {
      const base = i * AGENT_FRAME_STRIDE;
      const id = agents[base]!;
      const x = agents[base + 1]!;
      const y = agents[base + 2]!;
      const speed = agents[base + 4]!;
      speedSum += speed;
      stillStopped.set(id, speed < 0.1 ? (stopped.get(id) ?? 0) + 1 : 0);
      // Wrecks touch by definition: a crash is an incident, not a contact.
      if (agents[base + 6]! & AgentFlag.crashed) continue;
      const cx = Math.floor(x / CONTACT_M);
      const cy = Math.floor(y / CONTACT_M);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (const j of cells.get((cx + dx) * 100003 + cy + dy) ?? []) {
            const other = j * AGENT_FRAME_STRIDE;
            const distance = Math.hypot(x - agents[other + 1]!, y - agents[other + 2]!);
            if (distance >= CONTACT_M) continue;
            const a = Math.min(id, agents[other]!);
            const b = Math.max(id, agents[other]!);
            const key = `${a}-${b}`;
            now.add(key);
            closest = Math.min(closest, distance);
            if (close.has(key)) continue;
            episodeCount++;
            if (episodes.length < SHOWN_EPISODES)
              episodes.push({ tick: sim.currentTick, ids: [a, b], at: [x, y], distance });
          }
        }
      }
      const key = cx * 100003 + cy;
      const cell = cells.get(key);
      if (cell) cell.push(i);
      else cells.set(key, [i]);
    }
    close = now;
    stopped = stillStopped;
    if (count > 0) speedSamples.push(speedSum / count);
    if (speedSamples.length > SPEED_WINDOW_TICKS) speedSamples.shift();
  }

  const average = speedSamples.reduce((sum, v) => sum + v, 0) / (speedSamples.length || 1);
  const trips = session.demand?.trips;
  const stuckAt: [number, number][] = [];
  for (let i = 0; i < sim.agentCount; i++) {
    const base = i * AGENT_FRAME_STRIDE;
    if ((stopped.get(agents[base]!) ?? 0) >= STUCK_TICKS)
      stuckAt.push([agents[base + 1]!, agents[base + 2]!]);
  }
  return {
    ticks: sim.currentTick,
    peak,
    episodeCount,
    episodes,
    closest,
    averageKmh: average * 3.6,
    stuckAt,
    cars: sim.agentCount,
    arrived: trips?.filter((trip) => trip.status === 'arrived').length,
    cancelled: trips?.filter((trip) => trip.status === 'cancelled').length,
    applied: batches.length - refused.length - due.length,
    refused,
    removedAgents,
    incidents: [...incidents.values()],
    responses,
    towCalls,
    crewCalls,
  };
}

const options = parse(process.argv.slice(2));
let contacts = 0;
let refusals = 0;
for (const seed of options.seeds) {
  const result = run(scenarioFor(options, seed), options.minutes, options.edits);
  contacts += result.episodeCount;
  refusals += result.refused.length;
  if (options.edits.length > 0)
    console.log(
      `${options.map} seed ${seed}: applied ${result.applied} of ${options.edits.length} edit batches` +
        `, ${result.removedAgents} cars removed with their lanes`,
    );
  for (const refusal of result.refused) console.log(`  refused ${refusal}`);
  const trips =
    result.arrived === undefined
      ? ''
      : `, trips arrived ${result.arrived}, cancelled ${result.cancelled}`;
  console.log(
    `${options.map} seed ${seed}: ${result.episodeCount} contacts` +
      (result.episodeCount ? `, closest ${result.closest.toFixed(2)} m` : '') +
      `; peak ${result.peak} cars, ${result.cars} at the end, ` +
      `${result.averageKmh.toFixed(1)} km/h over the last 10 min, ` +
      `${result.stuckAt.length} stopped ≥ 5 min${trips} (${result.ticks} ticks)`,
  );
  if (options.chaos > 0) {
    const of = (kind: string) => result.incidents.filter((i) => i.kind === kind).length;
    const open = result.incidents.filter((i) => !i.cleared).length;
    const { responses } = result;
    const mean = responses.reduce((sum, s) => sum + s, 0) / (responses.length || 1);
    console.log(
      `  incidents ${result.incidents.length} (crashes ${of('crash')}, breakdowns ${of('breakdown')})` +
        `, tow calls ${result.towCalls}, arrived ${responses.length}, crew calls ${result.crewCalls}` +
        `, still open at the end ${open}` +
        (responses.length
          ? `; tow response ${mean.toFixed(0)} s on average, ${Math.max(...responses).toFixed(0)} s at most (sim)`
          : ''),
    );
  }
  if (result.stuckAt.length)
    console.log(
      `  stopped ≥ 5 min at ${result.stuckAt
        .slice(0, SHOWN_EPISODES)
        .map(([x, y]) => `(${x.toFixed(0)}, ${y.toFixed(0)})`)
        .join(' ')}`,
    );
  for (const episode of result.episodes)
    console.log(
      `  tick ${episode.tick}: cars ${episode.ids[0]} and ${episode.ids[1]} ` +
        `${episode.distance.toFixed(2)} m apart at (${episode.at[0].toFixed(1)}, ${episode.at[1].toFixed(1)})`,
    );
}
console.log(contacts ? `${contacts} contacts in all.` : 'No contacts.');
if (refusals) console.log(`${refusals} edit batches refused in all.`);
process.exitCode = contacts || refusals ? 1 : 0;
