import type { LaneGroups } from './lane-groups';
import { mix } from './prng';

// Routing (A10): drivers take the fastest route by travel time from road to
// road, where each road is a lane group (one direction of one road). A move
// from a group onto one of its exits costs the time on the quickest of the
// group's lanes that make that turn, plus the connectors through the junction,
// so a queue in a turn lane costs only the drivers who turn there. Travel
// times come from measured speeds (see Simulation). Only + − × ÷ and integer
// hashing, so every engine finds the same routes.

/** Each driver sees each road's time scaled by a factor in this range (decided 2026-10-29). */
const BIAS_MIN = 0.9;
const BIAS_MAX = 1.1;
/** Drivers switch only to a route that saves this share of the rest of theirs... */
const SWITCH_SHARE = 0.2;
/** ...and at least this many seconds (decided 2026-10-29). */
const SWITCH_S = 10;

/** One way to make a move: a lane of the group, then the connectors to the exit. */
interface Way {
  lane: number;
  connectors: Int32Array;
}

export interface RouteGraph {
  /** Per group, per exit (in `LaneGroups.exits` order): the ways to make that move. */
  ways: Way[][][];
  /** Per group, per exit: seconds to drive the group and through the junction, as of the last refresh. */
  cost: Float64Array[];
  /** The same on empty roads, at the speed limits, for trips' empty-road times. */
  free: Float64Array[];
  /** Per group: a hash of its stable id, which with a driver's key gives that driver's bias for it. */
  key: Int32Array;
  /** Per group: its place among the groups sorted by stable id, which breaks ties between routes. */
  rank: Int32Array;
}

/**
 * A driver's key for the bias: fixed by the run's seed and the driver's own
 * key (see `Simulation`), so it draws nothing from the PRNG and is the same
 * driver's in a replay.
 */
export function driverKey(seed: number, driver: number): number {
  return mix(seed, driver);
}

/** How much slower or faster than measured driver `driver` thinks the road with key `key` is. */
export function bias(driver: number, key: number): number {
  return BIAS_MIN + (BIAS_MAX - BIAS_MIN) * (mix(driver, key) / 4294967296);
}

/**
 * The group a pick lands on: of `candidates`, the one whose stable id scores
 * highest with `pickKey` (a tie goes to the lower rank), or -1 when there are
 * none. Each candidate's score depends only on the pick and on that group's
 * own id, never on the list. So when a group joins or leaves the candidates,
 * a pick changes only if that group wins it or won it; picking by index would
 * move every pick.
 */
export function pickByScore(
  pickKey: number,
  candidates: ArrayLike<number>,
  key: ArrayLike<number>,
  rank: ArrayLike<number>,
): number {
  let best = -1;
  let top = -1;
  for (let k = 0; k < candidates.length; k++) {
    const g = candidates[k]!;
    const score = mix(pickKey, key[g]!);
    if (score > top || (score === top && rank[g]! < rank[best]!)) {
      top = score;
      best = g;
    }
  }
  return best;
}

/** Whether a route costing `best` seconds is worth leaving one that costs `current` for. */
export function worthSwitching(current: number, best: number): boolean {
  return current - best >= SWITCH_S && best <= current * (1 - SWITCH_SHARE);
}

export function buildRouteGraph(G: LaneGroups): RouteGraph {
  const ways = G.exits.map((exits, g) =>
    Array.from(exits, (exit) => {
      const list: Way[] = [];
      for (const lane of G.lanes[g]!) {
        const connectors: number[] = [];
        let at = G.toward[lane]!.get(exit);
        // Through the junction (a roundabout's ring takes several connectors).
        while (at !== undefined && G.group[at]! < 0 && connectors.length < G.toward.length) {
          connectors.push(at);
          at = G.toward[at]!.get(exit);
        }
        if (at !== undefined && G.group[at] === exit) {
          list.push({ lane, connectors: Int32Array.from(connectors) });
        }
      }
      return list;
    }),
  );
  const key = Int32Array.from(G.ids, (id) => {
    let h = 0x811c9dc5;
    for (let k = 0; k < id.length; k++) h = Math.imul(h ^ id.charCodeAt(k), 0x01000193);
    return h;
  });
  const rank = new Int32Array(G.ids.length);
  G.ids
    .map((_, g) => g)
    .sort((a, b) => (G.ids[a]! < G.ids[b]! ? -1 : G.ids[a]! > G.ids[b]! ? 1 : 0))
    .forEach((g, k) => (rank[g] = k));
  const costs = () => G.exits.map((exits) => new Float64Array(exits.length));
  return { ways, cost: costs(), free: costs(), key, rank };
}

/** Recompute every move's cost (into `R.cost`, or `into`) from the lanes' travel times, in seconds. */
export function refreshCosts(
  R: RouteGraph,
  laneTime: Float64Array,
  into: Float64Array[] = R.cost,
): void {
  R.ways.forEach((moves, g) => {
    const cost = into[g]!;
    moves.forEach((list, e) => {
      let best = Number.POSITIVE_INFINITY;
      for (const { lane, connectors } of list) {
        let t = laneTime[lane]!;
        for (let k = 0; k < connectors.length; k++) t += laneTime[connectors[k]!]!;
        if (t < best) best = t;
      }
      cost[e] = best;
    });
  });
}

/** Seconds `path` takes on empty roads, leaving each of its groups but the last. */
export function freeTime(G: LaneGroups, R: RouteGraph, path: Int32Array): number {
  let total = 0;
  for (let k = 0; k < path.length - 1; k++) {
    total += R.free[path[k]!]![G.exits[path[k]!]!.indexOf(path[k + 1]!)]!;
  }
  return total;
}

/**
 * Seconds the rest of `path` takes, from its `step`-th group, as `driver` sees
 * it; infinite when a move on it no longer exists or nothing is left of it.
 */
export function pathCost(
  G: LaneGroups,
  R: RouteGraph,
  path: Int32Array,
  step: number,
  driver: number,
): number {
  if (step >= path.length - 1) return Number.POSITIVE_INFINITY;
  let total = 0;
  for (let k = step; k < path.length - 1; k++) {
    const g = path[k]!;
    const e = g < 0 ? -1 : G.exits[g]!.indexOf(path[k + 1]!);
    if (e < 0) return Number.POSITIVE_INFINITY;
    total += R.cost[g]![e]! * bias(driver, R.key[g]!);
  }
  return total;
}

/**
 * Dijkstra over groups, reusing its arrays between searches. Groups leave the
 * queue in order of time, ties by stable id, and each keeps the first way
 * found to it, so equal routes are settled by id, whatever order the groups
 * are stored in.
 */
export class RouteFinder {
  /** What the last route found costs, as its driver sees it, s. */
  cost = 0;
  private rank: Int32Array = new Int32Array(0);
  private dist = new Float64Array(0);
  private prev = new Int32Array(0);
  private seen = new Int32Array(0);
  private done = new Int32Array(0);
  private search = 0;
  private heapGroup: number[] = [];
  private heapDist: number[] = [];

  /**
   * The fastest route from group `from` to group `to` as `driver` sees it,
   * both ends included; null when there is none. With `leaveFirst` it must
   * leave `from` before it may end, so it finds the way round the block back
   * to `from` itself.
   */
  find(
    G: LaneGroups,
    R: RouteGraph,
    from: number,
    to: number,
    driver: number,
    leaveFirst = false,
  ): Int32Array | null {
    this.cost = 0;
    if (from === to && !leaveFirst) return Int32Array.of(from);
    const n = G.lanes.length;
    if (this.dist.length !== n) {
      this.dist = new Float64Array(n);
      this.prev = new Int32Array(n);
      this.seen = new Int32Array(n);
      this.done = new Int32Array(n);
      this.search = 0;
    }
    const { dist, prev, seen, done } = this;
    this.rank = R.rank;
    const run = ++this.search;
    this.heapGroup.length = 0;
    this.heapDist.length = 0;
    if (leaveFirst) {
      this.relax(G, R, from, 0, driver, run);
    } else {
      dist[from] = 0;
      seen[from] = run;
      this.push(from, 0);
    }
    while (this.heapGroup.length > 0) {
      const g = this.pop();
      if (done[g] === run) continue;
      done[g] = run;
      if (g === to) break;
      this.relax(G, R, g, dist[g]!, driver, run);
    }
    if (done[to] !== run) return null;
    this.cost = dist[to]!;
    const back = [to];
    let g = to;
    do {
      g = prev[g]!;
      back.push(g);
    } while (g !== from);
    return Int32Array.from(back.reverse());
  }

  /** Offer each exit of group `g`, reached in `base` seconds, a way through it. */
  private relax(
    G: LaneGroups,
    R: RouteGraph,
    g: number,
    base: number,
    driver: number,
    run: number,
  ): void {
    const { dist, prev, seen } = this;
    const factor = bias(driver, R.key[g]!);
    const exits = G.exits[g]!;
    const cost = R.cost[g]!;
    for (let e = 0; e < exits.length; e++) {
      const h = exits[e]!;
      const d = base + cost[e]! * factor;
      if (seen[h] !== run || d < dist[h]!) {
        seen[h] = run;
        dist[h] = d;
        prev[h] = g;
        this.push(h, d);
      }
    }
  }

  private before(a: number, b: number): boolean {
    const da = this.heapDist[a]!;
    const db = this.heapDist[b]!;
    return (
      da < db || (da === db && this.rank[this.heapGroup[a]!]! < this.rank[this.heapGroup[b]!]!)
    );
  }

  private swap(a: number, b: number): void {
    const { heapGroup: g, heapDist: d } = this;
    [g[a], g[b]] = [g[b]!, g[a]!];
    [d[a], d[b]] = [d[b]!, d[a]!];
  }

  private push(group: number, dist: number): void {
    let k = this.heapGroup.length;
    this.heapGroup.push(group);
    this.heapDist.push(dist);
    while (k > 0) {
      const parent = (k - 1) >> 1;
      if (!this.before(k, parent)) break;
      this.swap(k, parent);
      k = parent;
    }
  }

  private pop(): number {
    const top = this.heapGroup[0]!;
    const last = this.heapGroup.length - 1;
    this.swap(0, last);
    this.heapGroup.pop();
    this.heapDist.pop();
    let k = 0;
    for (;;) {
      const left = 2 * k + 1;
      const right = left + 1;
      let least = k;
      if (left < last && this.before(left, least)) least = left;
      if (right < last && this.before(right, least)) least = right;
      if (least === k) return top;
      this.swap(k, least);
      k = least;
    }
  }
}
