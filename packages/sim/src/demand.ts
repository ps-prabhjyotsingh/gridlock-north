import {
  DAY_S,
  SIM_DT_S,
  SIM_TICK_HZ,
  type DayProfile,
  type TripFlow,
  type TripPurpose,
  type TripsDemand,
  type Zone,
} from '@gridlock/contracts';
import { createPrng, type Prng } from './prng';
import { DEPART_IMPOSSIBLE, DEPART_WAIT, type Simulation } from './simulation';
import { zoneCentre } from './zones';

// Trip demand (A11, contract C3): every zone of a flow's origin land uses
// starts trips in proportion to its size, through the day by the flow's
// profile, to destinations picked by a gravity model. The worker starts
// `tripsPerDay × busyness ÷ clockScale` of them, so each car stands for
// `clockScale` real trips and the cars out at once match a real town at any
// clock speed. Per tick that is `size × tripsPerDay × busyness × rate(t) ×
// dt`, with the profile scaled to one over the day: the clock scale cancels.

/** A tick's expected trips from one zone are drawn in steps of at most this many, each a fair coin. */
const MAX_DRAW = 0.25;
const DEFAULT_MAX_AGENTS = 5000;

/** One trip, from the moment it is due until its car arrives or it is cancelled. */
export interface TripRecord {
  purpose: TripPurpose;
  /** The zone ids at either end. */
  from: string;
  to: string;
  /** The way home of a round trip (a school drop-off's, say). */
  back: boolean;
  /** Who drives it: the same number in a replay, and the same for a trip and its way home. */
  driver: number;
  /** Ticks: when it fell due; when its car pulled out (-1 until then); when it ended (-1 until then). */
  dueTick: number;
  departTick: number;
  endTick: number;
  /** Seconds it would take on empty roads, along its route as planned when it set off (decided 2026-10-28). */
  freeFlowS: number;
  status: 'waiting' | 'driving' | 'arrived' | 'cancelled';
  /**
   * Cancelled as a wreck or a broken-down car. Trip goals leave such a trip
   * out; any other cancelled trip lost its road or its way to an edit, and
   * still counts (C15).
   */
  towed?: boolean;
}

interface Origin {
  zone: number;
  /** Expected trips per tick at a profile rate of 1. */
  perTick: number;
  /** Destination zones and their running gravity weights. */
  to: Int32Array;
  cumulative: Float64Array;
}

/** Whether a zone is one a flow's trips start or end in: the rest of the city past the map's edge (C16) always is. */
const takesPart = (zone: Zone, landUses: readonly Zone['landUse'][]): boolean =>
  zone.outside === true || landUses.includes(zone.landUse);

interface Flow {
  flow: TripFlow;
  /** Seconds of the day the profile spans at a rate of 1: what it is divided by. */
  integral: number;
  origins: Origin[];
}

/** The rate a profile gives at `t` seconds into the day: straight lines between its points, zero outside them. */
export function profileRate(profile: DayProfile, t: number): number {
  for (let k = 1; k < profile.length; k++) {
    const [t0, r0] = profile[k - 1]!;
    const [t1, r1] = profile[k]!;
    if (t >= t0 && t < t1) return r0 + ((r1 - r0) * (t - t0)) / (t1 - t0);
  }
  return 0;
}

/**
 * The trips of a `trips` scenario: generates them tick by tick, queues each
 * at its zone until its car can pull out, schedules the ways home of round
 * trips, and keeps a record of every trip. Draws from its own PRNG stream, so
 * nothing the cars do shifts which trips start; and it numbers each trip's
 * driver, so the same driver makes the same trip in a replay with edits.
 */
export class TripDemand {
  readonly trips: TripRecord[] = [];
  private readonly zones: Zone[];
  private readonly flows: Flow[];
  private readonly rng: Prng;
  private readonly maxAgents: number;
  /** Per zone, its trips waiting to pull out, oldest first. */
  private readonly queues: number[][];
  /** Each trip's flow, and the zones at either end. */
  private readonly flowOf: number[] = [];
  private readonly fromOf: number[] = [];
  private readonly toOf: number[] = [];
  /**
   * Each trip's driver number: outbound trips count up in the order they fall
   * due, which only the seed and the clock decide; a way home keeps its
   * outbound trip's. Trip numbers won't do: ways home fall due when the car
   * arrives, so an edit that changes arrival times renumbers every trip after.
   */
  private readonly driverOf: number[] = [];
  private drivers = 0;
  /** Ways home not yet due: the tick they fall due and the outbound trip. */
  private returns: { tick: number; trip: number }[] = [];

  constructor(demand: TripsDemand, zones: Zone[], seed: number) {
    this.zones = zones;
    this.rng = createPrng((seed ^ 0x5bd1e995) >>> 0);
    this.maxAgents = demand.maxAgents ?? DEFAULT_MAX_AGENTS;
    this.queues = zones.map(() => []);
    const busyness = demand.busyness ?? 1;
    const centres = zones.map(zoneCentre);
    this.flows = demand.flows.map((flow) => {
      let integral = 0;
      for (let k = 1; k < flow.profile.length; k++) {
        const [t0, r0] = flow.profile[k - 1]!;
        const [t1, r1] = flow.profile[k]!;
        integral += ((t1 - t0) * (r0 + r1)) / 2;
      }
      const origins: Origin[] = [];
      zones.forEach((zone, z) => {
        const size = zone[flow.from.size];
        if (size <= 0 || !takesPart(zone, flow.from.landUses)) return;
        // Gravity: size ÷ (1 + (d / decayM)²), never the zone it starts from.
        const to: number[] = [];
        const cumulative: number[] = [];
        let total = 0;
        zones.forEach((other, o) => {
          const weight = other[flow.to.size];
          if (o === z || weight <= 0 || !takesPart(other, flow.to.landUses)) return;
          const dx = centres[o]![0] - centres[z]![0];
          const dy = centres[o]![1] - centres[z]![1];
          total += weight / (1 + (dx * dx + dy * dy) / (flow.decayM * flow.decayM));
          to.push(o);
          cumulative.push(total);
        });
        if (to.length === 0) return;
        origins.push({
          zone: z,
          perTick: (size * flow.tripsPerDay * busyness * SIM_DT_S) / integral,
          to: Int32Array.from(to),
          cumulative: Float64Array.from(cumulative),
        });
      });
      return { flow, integral, origins };
    });
  }

  /**
   * Before the tick after `sim.currentTick`, at game-clock time `clockS`:
   * start the trips that fall due, then let each zone's waiting cars pull out
   * in order while the road has room and the car limit allows.
   */
  startTrips(sim: Simulation, clockS: number): void {
    const tick = sim.currentTick;
    const timeOfDay = clockS % DAY_S;
    this.flows.forEach(({ flow, origins }, f) => {
      const rate = profileRate(flow.profile, timeOfDay);
      if (rate <= 0) return;
      for (const origin of origins) {
        const expected = origin.perTick * rate;
        const steps = Math.ceil(expected / MAX_DRAW);
        for (let k = 0; k < steps; k++) {
          if (this.rng.next() >= expected / steps) continue;
          const pick = this.rng.next() * origin.cumulative.at(-1)!;
          let lo = 0;
          let hi = origin.cumulative.length - 1;
          while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (origin.cumulative[mid]! > pick) hi = mid;
            else lo = mid + 1;
          }
          this.queue(f, origin.zone, origin.to[lo]!, false, tick, this.drivers++);
        }
      }
    });
    // Ways home of round trips whose wait is over, in the order they were scheduled.
    if (this.returns.some((due) => due.tick <= tick)) {
      for (const { trip } of this.returns.filter((due) => due.tick <= tick)) {
        const driver = this.driverOf[trip]!;
        this.queue(this.flowOf[trip]!, this.toOf[trip]!, this.fromOf[trip]!, true, tick, driver);
      }
      this.returns = this.returns.filter((due) => due.tick > tick);
    }
    this.queues.forEach((queue, zone) => {
      while (queue.length > 0 && sim.agentCount < this.maxAgents) {
        const trip = queue[0]!;
        const record = this.trips[trip]!;
        const outcome = sim.depart(zone, this.toOf[trip]!, trip, this.driverOf[trip]!);
        if (outcome === DEPART_WAIT) break;
        queue.shift();
        if (outcome === DEPART_IMPOSSIBLE) {
          record.status = 'cancelled';
          record.endTick = tick;
        } else {
          record.status = 'driving';
          record.departTick = tick;
          record.freeFlowS = sim.departFreeS;
        }
      }
    });
  }

  /** After a tick or an edit: note the trips whose cars arrived or were cancelled, and schedule ways home. */
  collect(sim: Simulation): void {
    for (const { trip, tick, arrived, towed } of sim.takeTripOutcomes()) {
      const record = this.trips[trip]!;
      record.status = arrived ? 'arrived' : 'cancelled';
      record.endTick = tick;
      if (towed) record.towed = true;
      const wait = this.flows[this.flowOf[trip]!]!.flow.returnAfterS;
      if (arrived && !record.back && wait !== undefined) {
        this.returns.push({ tick: tick + Math.round(wait * SIM_TICK_HZ), trip });
      }
    }
  }

  /** How many trips are waiting at their zones to pull out. */
  get waiting(): number {
    return this.queues.reduce((sum, queue) => sum + queue.length, 0);
  }

  private queue(
    flow: number,
    from: number,
    to: number,
    back: boolean,
    tick: number,
    driver: number,
  ): void {
    this.flowOf.push(flow);
    this.fromOf.push(from);
    this.toOf.push(to);
    this.driverOf.push(driver);
    this.queues[from]!.push(this.trips.length);
    this.trips.push({
      purpose: this.flows[flow]!.flow.purpose,
      from: this.zones[from]!.id,
      to: this.zones[to]!.id,
      back,
      driver,
      dueTick: tick,
      departTick: -1,
      endTick: -1,
      freeFlowS: 0,
      status: 'waiting',
    });
  }
}
