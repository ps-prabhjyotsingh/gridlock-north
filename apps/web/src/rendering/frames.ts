import {
  AGENT_FRAME_FIELDS,
  AGENT_FRAME_STRIDE,
  SIM_TICK_HZ,
  type FrameEvent,
  type SimSpeed,
} from '@gridlock/contracts';

export type Agent = Record<(typeof AGENT_FRAME_FIELDS)[number], number>;
export interface TimedFrame {
  agents: Map<number, Agent>;
  arrivedAt: number;
}

export function decodeFrame(frame: FrameEvent, arrivedAt: number): TimedFrame {
  const values = new Float32Array(frame.agents);
  if (values.length !== frame.agentCount * AGENT_FRAME_STRIDE)
    throw new Error('Invalid agent frame length');
  const agents = new Map<number, Agent>();
  for (let offset = 0; offset < values.length; offset += AGENT_FRAME_STRIDE) {
    const agent = {} as Agent;
    AGENT_FRAME_FIELDS.forEach((field, index) => {
      agent[field] = values[offset + index]!;
    });
    agents.set(agent.id, agent);
  }
  return { agents, arrivedAt };
}

export function interpolationAlpha(now: number, arrivedAt: number, speed: SimSpeed): number {
  if (speed === 0) return 1;
  return Math.max(0, Math.min(1, (now - arrivedAt) / (1000 / SIM_TICK_HZ / speed)));
}

export function lerp(from: number, to: number, alpha: number): number {
  return from + (to - from) * alpha;
}

export function interpolateHeading(from: number, to: number, alpha: number): number {
  const circle = Math.PI * 2;
  const delta = ((((to - from + Math.PI) % circle) + circle) % circle) - Math.PI;
  return from + delta * alpha;
}

/**
 * The car or walker a tap picks: the nearest to a map point within `reach`
 * metres of it (05-interactions.md: 22 points around each), or none. Of two
 * equally near, the one with the lower id, so the same tap picks the same one.
 */
export function nearestAgent(
  agents: readonly Agent[],
  point: readonly [number, number],
  reach: number,
): Agent | null {
  let best: Agent | null = null;
  let nearest = reach * reach;
  for (const agent of agents) {
    const distance = (agent.x - point[0]) ** 2 + (agent.y - point[1]) ** 2;
    if (distance < nearest || (distance === nearest && best && agent.id < best.id)) {
      best = agent;
      nearest = distance;
    } else if (distance === nearest && !best && distance <= reach * reach) {
      best = agent;
    }
  }
  return best;
}

type Place = readonly [number, number];
const apart = (a: Place, b: Place) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/**
 * What a tap picks before the map's roads and lanes get it
 * (05-interactions.md › Gestures and priority):
 *
 * - a hint pin under the tap: its junction, whatever stands there. A jammed
 *   junction is full of cars, and the pin is how its card is reached;
 * - else the nearest car or walker within `reach`, unless the tap is nearer
 *   the middle of a junction than it is to that car: then the junction.
 *
 * Null leaves the tap to the map (a junction, a road, or nothing).
 */
export function pickBeforeMap(
  tap: Place,
  on: {
    agents: readonly Agent[];
    /** How near a tap must be to a car, and to a pin's middle if the pin is drawn smaller: metres. */
    reach: number;
    /** The pins on the map, each where it is drawn. */
    pins: readonly { nodeId: string; at: Place }[];
    pinRadius: number;
    /** The middle of the junction the map would pick for this tap, if it would pick one. */
    junction: Place | null;
  },
): { pin: string } | { agent: Agent } | null {
  const pinReach = Math.max(on.reach, on.pinRadius);
  const pin = on.pins
    .map((item) => ({ nodeId: item.nodeId, distance: apart(item.at, tap) }))
    .filter((item) => item.distance <= pinReach)
    .sort((a, b) => a.distance - b.distance || a.nodeId.localeCompare(b.nodeId))[0];
  if (pin) return { pin: pin.nodeId };
  const agent = nearestAgent(on.agents, tap, on.reach);
  if (!agent) return null;
  if (on.junction && apart(on.junction, tap) <= apart([agent.x, agent.y], tap)) return null;
  return { agent };
}
