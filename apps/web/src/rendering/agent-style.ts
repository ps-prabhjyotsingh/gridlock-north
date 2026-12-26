import { AgentFlag, AgentKind, EMOTE_PRIORITY } from '@gridlock/contracts';
import { mapTokens } from '../theme/map-tokens';
import type { Agent } from './frames';

const colours = [
  mapTokens.color.vehicle,
  mapTokens.color.van,
  mapTokens.color.trailer,
  mapTokens.color.pedestrian,
  mapTokens.color.ambulance,
  mapTokens.color.fireTruck,
  mapTokens.color.towTruck,
  mapTokens.color.roadCrew,
];

export function agentKind(kind: number): number {
  return Number.isInteger(kind) && kind >= 0 && kind < colours.length ? kind : AgentKind.car;
}

/** State texture: intact, crossed wreck, or warning triangle. */
export function agentState(flags: number): number {
  return flags & AgentFlag.crashed ? 1 : flags & AgentFlag.brokenDown ? 2 : 0;
}

/**
 * A vehicle's body colour now. Cars come in the design's body colours, one
 * each, picked by `id`; braking shows as brake lights, and flashing lights
 * as a light bar on the roof (vehicle-art.ts), not in the body, which keeps
 * its kind's colour.
 */
export function agentTint(kind: number, flags: number, spotted: boolean, id = 0): string {
  if (flags & AgentFlag.crashed) return mapTokens.color.vehicleCrash;
  if (flags & AgentFlag.brokenDown) return mapTokens.color.vehicleBreakdown;
  if (flags & AgentFlag.parked) return mapTokens.color.vehicleParked;
  if (spotted && flags & AgentFlag.chaos) return mapTokens.color.vehicleChaos;
  if (agentKind(kind) === AgentKind.car) {
    const bodies = mapTokens.agents.carBodies;
    return bodies[Math.abs(Math.trunc(id)) % bodies.length]!;
  }
  return colours[agentKind(kind)]!;
}

/** Updated at worker frame frequency; retain only ids still in the run. */
export class SpottedAgents {
  readonly ids = new Set<number>();
  private tick = -1;
  reset(): void {
    this.ids.clear();
    this.tick = -1;
  }
  update(agents: Map<number, Agent>, tick: number): void {
    if (tick < this.tick) this.reset();
    this.tick = tick;
    for (const id of this.ids) if (!agents.has(id)) this.ids.delete(id);
    for (const agent of agents.values()) {
      if (agent.emote !== 0) this.ids.add(agent.id);
    }
  }
}

const ranks = new Int8Array(16).fill(-1);
EMOTE_PRIORITY.forEach((emote, rank) => {
  ranks[emote] = rank;
});

/** Fixed scratch storage: O(agents × cap), with no sorting or allocation per draw. */
export class EmoteSelection {
  readonly agents: (Agent | undefined)[] = new Array(mapTokens.agents.emoteCap);
  private readonly distances = new Float64Array(mapTokens.agents.emoteCap);
  count = 0;

  select(
    agents: readonly Agent[],
    x: number,
    y: number,
    halfWidth: number,
    halfHeight: number,
  ): void {
    this.count = 0;
    this.agents.fill(undefined);
    for (let i = 0; i < agents.length; i++) {
      const agent = agents[i]!;
      const rank = ranks[agent.emote] ?? -1;
      if (rank < 0 || Math.abs(agent.x - x) > halfWidth || Math.abs(agent.y - y) > halfHeight)
        continue;
      const distance = (agent.x - x) ** 2 + (agent.y - y) ** 2;
      let at = 0;
      while (at < this.count) {
        const other = this.agents[at]!;
        const otherRank = ranks[other.emote]!;
        if (
          rank < otherRank ||
          (rank === otherRank &&
            (distance < this.distances[at]! ||
              (distance === this.distances[at] && agent.id < other.id)))
        )
          break;
        at++;
      }
      if (at >= this.agents.length) continue;
      this.count = Math.min(this.count + 1, this.agents.length);
      for (let j = this.count - 1; j > at; j--) {
        this.agents[j] = this.agents[j - 1];
        this.distances[j] = this.distances[j - 1]!;
      }
      this.agents[at] = agent;
      this.distances[at] = distance;
    }
  }
}
