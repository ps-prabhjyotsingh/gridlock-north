import {
  SIM_TICK_HZ,
  type Edit,
  type InspectTarget,
  type InspectedEvent,
  type JunctionDelaysEvent,
  type LaneGraph,
  type LoadProgressEvent,
  type PriceTable,
  type RoadNetwork,
  type RunEnd,
  type RunKey,
  type RunStatusEvent,
  type Scenario,
} from '@gridlock/contracts';
import { rulesPack } from '@gridlock/rules';
import { chaosSettingsFor } from './chaos';
import { TripDemand } from './demand';
import { resolveLaneGraph } from './maps';
import { LaneGraphBuildError, buildLaneGraph } from './network-graph';
import { EditFailure, applyEdits, placeOf, type AppliedEdits } from './network-edits';
import { ON_V1_PRICES } from './pricing';
import {
  Ledger,
  METER_EVERY_TICKS,
  canonical,
  goalProgress,
  meterAfter,
  tripFigures,
} from './run-status';
import { Simulation } from './simulation';
import { spikeGridNetwork } from './spike-grid';

/** Edits applied at a tick boundary: after `tick` ticks ran, before the next. */
export interface EditLogEntry {
  tick: number;
  edits: Edit[];
}

/** What an applied edit changed, for `mapChanged`. */
export interface EditOutcome {
  tick: number;
  network: RoadNetwork;
  laneGraph: LaneGraph;
  inverse: Edit[];
  cost: number;
  removedAgents: number;
}

/**
 * A 53-bit hash of a text as 14 hex digits (cyrb53): integer maths alone, so
 * every browser gives the same. Names a run's map and edits in its run key.
 */
export function textHash(text: string, seed = 0): string {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let k = 0; k < text.length; k++) {
    const c = text.charCodeAt(k);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const high = (h2 & 0x1fffff) >>> 0;
  const low = h1 >>> 0;
  return high.toString(16).padStart(6, '0') + low.toString(16).padStart(8, '0');
}

/** A trips scenario runs this much of the game clock before its start time (decided 2026-10-29). */
const WARMUP_GAME_S = 3600;

/** The editable road network behind a scenario's map, if it has one. */
function networkOf(scenario: Scenario): RoadNetwork | null {
  switch (scenario.map.kind) {
    case 'network':
      return scenario.map.network;
    case 'spike-grid':
      return spikeGridNetwork(scenario.map.params);
    default:
      return null;
  }
}

/**
 * One run of a scenario: its map (an editable road network when it has one),
 * the lane graph built from it, the simulation, its trip demand, and the log
 * of edits applied so far. The worker's driver runs one in real time;
 * `replay` re-runs a log. The same scenario, seed and log always give the
 * same run.
 */
export class Session {
  readonly scenario: Scenario;
  readonly prices: PriceTable;
  readonly sim: Simulation;
  /** A trips scenario's demand, with a record of every trip; null for a fixed fleet. */
  readonly demand: TripDemand | null = null;
  /**
   * Ticks run before the scenario's start time: a trips scenario runs the
   * game hour before it (or from midnight, if it starts earlier), so its town
   * is already busy when the run begins. Part of the run, so replays match.
   */
  readonly warmupTicks: number = 0;
  network: RoadNetwork | null;
  laneGraph: LaneGraph;
  readonly log: EditLogEntry[] = [];
  /** The money spent on the level, with exact undo (C15). A rewind hands it on to the new run. */
  readonly ledger: Ledger;
  /** The gridlock meter, 0 to 1 (C15), and the highest it has been since the run's start time. */
  gridlock = 0;
  peakGridlock = 0;
  /** How the run ended, once it has (C15): it then runs no more ticks and takes no edits. */
  ended: RunEnd | null = null;
  private crashesAtStart = 0;
  /**
   * The run key's edits hash (C12): of the map the run started on, then of
   * each batch applied since with its tick.
   */
  private editsHash = '';
  /** Game minutes from the start time whose trip delays are already out (C12). */
  private minutesDone = 0;
  /** Per-minute trip delays not yet taken by the driver, oldest first (C12). */
  private delaysOut: JunctionDelaysEvent[] = [];

  /**
   * `onProgress` hears how far loading has got (C14): `roads` before the
   * lanes are built, `traffic` before the warm-up runs.
   */
  constructor(
    scenario: Scenario,
    prices: PriceTable = ON_V1_PRICES,
    onProgress?: (step: LoadProgressEvent['step']) => void,
    ledger: Ledger = new Ledger(),
  ) {
    this.scenario = scenario;
    this.prices = prices;
    this.ledger = ledger;
    onProgress?.('roads');
    this.network = networkOf(scenario);
    this.laneGraph = this.network ? buildLaneGraph(this.network) : resolveLaneGraph(scenario.map);
    const { demand } = scenario;
    this.sim = new Simulation(
      this.laneGraph,
      scenario.seed,
      demand.kind === 'fixed_fleet' ? demand.agents : 0,
      {
        chaos: chaosSettingsFor(scenario),
        clockScale: scenario.clockScale ?? 1,
        rules: rulesPack(scenario.rulesPackId),
      },
    );
    onProgress?.('traffic');
    if (demand.kind === 'trips') {
      this.demand = new TripDemand(demand, this.laneGraph.zones, scenario.seed);
      const warmup = Math.min(WARMUP_GAME_S, scenario.startTimeS) / (scenario.clockScale ?? 1);
      this.warmupTicks = Math.round(warmup * SIM_TICK_HZ);
      while (this.sim.currentTick < this.warmupTicks) this.step();
    }
    this.crashesAtStart = this.sim.crashCount;
    // Trips that left a junction during the warm-up are not part of the run's minutes.
    this.sim.takeJunctionDelays();
    this.editsHash = textHash(canonical(this.network ?? scenario.map));
  }

  /** Which run this is (C12): the seed, and a hash of its map and every edit since. */
  get runKey(): RunKey {
    return { seed: this.scenario.seed, editsHash: this.editsHash };
  }

  /** The per-minute trip delays (C12) since the last call, oldest first. */
  takeJunctionDelays(): JunctionDelaysEvent[] {
    const out = this.delaysOut;
    this.delaysOut = [];
    return out;
  }

  /**
   * After a tick: once the game clock passes a whole minute from the start
   * time, that minute's trip delays (C12) are ready to send, in order. If one
   * tick passes several minutes (a very fast clock), the trips go to the first.
   */
  private closeMinutes(): void {
    const sinceStartS = this.clockS - this.scenario.startTimeS;
    if (sinceStartS < (this.minutesDone + 1) * 60) return;
    let junctions = this.sim.takeJunctionDelays();
    while (sinceStartS >= (this.minutesDone + 1) * 60) {
      this.delaysOut.push({
        type: 'junctionDelays',
        tick: this.sim.currentTick,
        run: this.runKey,
        minute: this.minutesDone,
        junctions,
      });
      junctions = [];
      this.minutesDone++;
    }
  }

  /** Dollars left: the scenario's budget less what was spent; undefined with no budget (Casual). */
  get money(): number | undefined {
    const { budget } = this.scenario;
    return budget === undefined ? undefined : Math.max(0, budget - this.ledger.spent);
  }

  /** Where the run stands (C15): the meter, the money, each goal, and how it ended. */
  status(): Omit<RunStatusEvent, 'type'> {
    const tick = this.sim.currentTick;
    const figures = {
      trips: tripFigures(this.demand?.trips ?? [], this.warmupTicks, tick),
      peakGridlock: this.peakGridlock,
      spent: this.ledger.spent,
      crashes: this.sim.crashCount - this.crashesAtStart,
    };
    const { money } = this;
    return {
      tick,
      // To three decimals, but never shown full before it is: 1 ends the run.
      gridlock: this.gridlock >= 1 ? 1 : Math.min(0.999, Math.round(this.gridlock * 1000) / 1000),
      ...(money === undefined ? {} : { money }),
      spent: this.ledger.spent,
      goals: this.scenario.goals.map((goal) => goalProgress(goal, figures)),
      ...(this.ended ? { ended: this.ended } : {}),
    };
  }

  /**
   * After a tick: once a sim second the meter moves with the share of cars
   * stuck; and the run ends if the meter is full, or at the first tick the
   * clock has reached the end. A Casual run never ends; nothing is measured
   * during the warm-up.
   */
  private judge(): void {
    const sinceStart = this.sim.currentTick - this.warmupTicks;
    if (sinceStart <= 0) return;
    if (sinceStart % METER_EVERY_TICKS === 0) {
      this.gridlock = meterAfter(this.gridlock, this.sim.stuckCount, this.sim.agentCount);
      if (this.gridlock > this.peakGridlock) this.peakGridlock = this.gridlock;
    }
    if (this.scenario.mode === 'casual') return;
    const { startTimeS, durationS } = this.scenario;
    if (this.gridlock >= 1) {
      this.ended = { reason: 'gridlock', stars: 0 };
    } else if (durationS !== undefined && this.clockS >= startTimeS + durationS) {
      const met = this.status().goals.filter((goal) => goal.met).length;
      this.ended = { reason: 'finished', stars: met };
    }
  }

  /**
   * What an agent, a junction or a parking lot is doing now, for
   * tap-for-details: the answer to an `inspect` command. `gone` when the
   * agent has left the map or the id is unknown.
   */
  inspect(target: InspectTarget): InspectedEvent['result'] {
    const tenths = (seconds: number): number => Math.round(seconds * 10) / 10;
    if (target.kind === 'agent') {
      const insight = this.sim.inspectAgent(target.agentId);
      if (!insight) return { kind: 'gone' };
      const { trip, stoppedS, ...rest } = insight;
      const record = trip >= 0 ? this.demand?.trips[trip] : undefined;
      return {
        kind: 'agent',
        agentId: target.agentId,
        ...rest,
        stoppedS: tenths(stoppedS),
        ...(record
          ? {
              trip: {
                purpose: record.purpose,
                mode: 'car',
                fromZoneId: record.from,
                toZoneId: record.to,
                elapsedS: tenths((this.sim.currentTick - record.departTick) / SIM_TICK_HZ),
                emptyRoadS: tenths(record.freeFlowS),
              },
            }
          : {}),
      };
    }
    if (target.kind === 'node') {
      const insight = this.sim.inspectNode(target.nodeId);
      return insight ? { kind: 'node', nodeId: target.nodeId, ...insight } : { kind: 'gone' };
    }
    const lot = this.network?.parkingLots?.find((l) => l.id === target.lotId);
    if (!lot) return { kind: 'gone' };
    // Nobody parks until A22: a lot is empty, and nobody is looking for a spot.
    return {
      kind: 'lot',
      lotId: lot.id,
      capacity: lot.capacity,
      occupied: 0,
      lookingForParking: 0,
    };
  }

  /**
   * The game clock (C3): seconds since Monday 00:00, `startTimeS` when the
   * warm-up ends, running `clockScale` times faster than the cars.
   */
  get clockS(): number {
    const seconds = (this.sim.currentTick - this.warmupTicks) / SIM_TICK_HZ;
    return this.scenario.startTimeS + seconds * (this.scenario.clockScale ?? 1);
  }

  /**
   * One tick: trips falling due set off, the cars move, and trips that ended
   * are noted. A run that has ended stays as it is.
   */
  step(): void {
    if (this.ended) return;
    this.demand?.startTrips(this.sim, this.clockS);
    this.sim.step();
    this.demand?.collect(this.sim);
    this.judge();
    this.closeMinutes();
  }

  /**
   * Check and price edits against the current network without applying
   * them. An undo or a redo costs exactly what the batch it reverses or
   * repeats did (C15).
   */
  quote(edits: readonly Edit[]): number {
    return this.ledger.cost(edits, this.prepare(edits).applied.cost);
  }

  /**
   * Apply edits now, at the current tick boundary, all or nothing; throws
   * `EditFailure` and changes nothing when they can't apply, when the run
   * has ended, or when they cost more than the money left. Cars move to the
   * new lane graph (see `Simulation.replaceGraph`) and the edits are logged.
   */
  edit(edits: Edit[]): EditOutcome {
    const last = edits.length - 1;
    if (this.ended) throw new EditFailure('run_ended', last, 'The run has ended');
    const { applied, laneGraph } = this.prepare(edits);
    const cost = this.ledger.cost(edits, applied.cost);
    const { money } = this;
    if (money !== undefined && cost > money) {
      throw new EditFailure('over_budget', last, `Costs $${cost} with $${money} left`);
    }
    this.ledger.record(edits, applied.inverse, cost);
    const removedAgents = this.sim.replaceGraph(laneGraph);
    this.demand?.collect(this.sim);
    this.network = applied.network;
    this.laneGraph = laneGraph;
    const tick = this.sim.currentTick;
    this.log.push({ tick, edits: structuredClone(edits) });
    this.editsHash = textHash(`${this.editsHash}|${tick}|${canonical(edits)}`);
    return {
      tick,
      network: applied.network,
      laneGraph,
      inverse: applied.inverse,
      cost,
      removedAgents,
    };
  }

  /**
   * A fresh run from tick 0 with the same seed, on the map as edited so far:
   * rewinding after edits replays the rush hour on the new layout. The money
   * spent stays spent, and the last edits can still be undone.
   */
  restart(onProgress?: (step: LoadProgressEvent['step']) => void): Session {
    if (this.log.length === 0 || !this.network) {
      return new Session(this.scenario, this.prices, onProgress, this.ledger);
    }
    const map = { kind: 'network', network: this.network } as const;
    return new Session({ ...this.scenario, map }, this.prices, onProgress, this.ledger);
  }

  private prepare(edits: readonly Edit[]): { applied: AppliedEdits; laneGraph: LaneGraph } {
    if (!this.network) {
      throw new EditFailure('no_network', 0, 'The loaded map is not an editable road network');
    }
    const applied = applyEdits(this.network, edits, this.prices);
    // Roads the edits touched, or that meet a node they touched (a junction that
    // grows shortens its other roads), must leave room for a car between junctions.
    const touched = applied.lastTouched;
    const minLengthFor = new Set(
      applied.network.roads
        .filter((r) => touched.has(r.id) || touched.has(r.fromNodeId) || touched.has(r.toNodeId))
        .map((r) => r.id),
    );
    try {
      return { applied, laneGraph: buildLaneGraph(applied.network, { minLengthFor }) };
    } catch (error) {
      if (!(error instanceof LaneGraphBuildError)) throw error;
      const editIndex = applied.lastTouched.get(error.id) ?? edits.length - 1;
      throw new EditFailure(
        error.reason,
        editIndex,
        error.message,
        placeOf(applied.network, error.id),
      );
    }
  }
}

/**
 * Re-run a scenario for `ticks` ticks, applying each logged batch at its tick:
 * how golden replays with edits reproduce a run exactly.
 */
export function replay(
  scenario: Scenario,
  log: readonly EditLogEntry[],
  ticks: number,
  prices: PriceTable = ON_V1_PRICES,
): Session {
  const session = new Session(scenario, prices);
  let next = 0;
  for (;;) {
    while (next < log.length && log[next]!.tick === session.sim.currentTick) {
      session.edit(structuredClone(log[next]!.edits));
      next++;
    }
    // A run that ended early stops where it ended, as it did the first time.
    if (session.sim.currentTick >= ticks || session.ended) break;
    session.step();
  }
  return session;
}
