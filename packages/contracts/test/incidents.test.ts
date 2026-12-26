import { describe, expect, it } from 'vitest';
import {
  AGENT_FRAME_STRIDE,
  FrameEventSchema,
  FromWorkerMessageSchema,
  IncidentEventSchema,
  type IncidentEvent,
} from '../src/index';

/** A red-light runner hits a van; a tow truck and an ambulance come; the tow truck clears it. */
const crashChain: IncidentEvent[] = [
  {
    id: 10,
    incidentId: 10,
    kind: 'crash',
    cause: 'ran_red_light',
    tick: 900,
    x: 410.5,
    y: 352,
    nodeId: 'main-x-elm',
    agentIds: [31, 57],
    laneIds: ['main-1:f0', 'elm-2:b0'],
    injury: true,
    speedKmh: 46,
    limitKmh: 50,
  },
  {
    id: 11,
    incidentId: 10,
    kind: 'call',
    cause: 'ran_red_light',
    tick: 900,
    x: 410.5,
    y: 352,
    agentIds: [88],
    responder: 'tow_truck',
  },
  {
    id: 12,
    incidentId: 10,
    kind: 'call',
    cause: 'ran_red_light',
    tick: 900,
    x: 410.5,
    y: 352,
    agentIds: [89],
    responder: 'ambulance',
  },
  {
    id: 15,
    incidentId: 10,
    kind: 'on_scene',
    cause: 'ran_red_light',
    tick: 2710,
    x: 410.5,
    y: 352,
    agentIds: [88],
    responder: 'tow_truck',
    responseS: 181,
  },
  {
    id: 19,
    incidentId: 10,
    kind: 'cleared',
    cause: 'ran_red_light',
    tick: 3910,
    x: 410.5,
    y: 352,
    agentIds: [88],
    responder: 'tow_truck',
    laneIds: [],
  },
];

const nearMiss: IncidentEvent = {
  id: 20,
  incidentId: 20,
  kind: 'near_miss',
  cause: 'jaywalking',
  tick: 4000,
  x: 120,
  y: 88,
  roadId: 'elm-3',
  agentIds: [140, 61],
  spareS: 0.8,
};

const frame = {
  type: 'frame',
  tick: 4000,
  simTimeS: 400,
  agentCount: 1,
  agents: new Float32Array(AGENT_FRAME_STRIDE).buffer,
  laneSignals: new Uint8Array(4).buffer,
};

function issues(event: unknown): string[] {
  const result = IncidentEventSchema.safeParse(event);
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
}

describe('incident events', () => {
  it('describe a crash chain, a building call and a near-miss', () => {
    const fire: IncidentEvent = {
      id: 30,
      incidentId: 30,
      kind: 'call',
      cause: 'building_fire',
      tick: 5000,
      x: 600,
      y: 200,
      zoneId: 'plaza',
      agentIds: [200],
      responder: 'fire_truck',
    };
    for (const event of [...crashChain, nearMiss, fire]) {
      expect(IncidentEventSchema.safeParse(event).success).toBe(true);
    }
  });

  it('refuse an unknown kind or cause, and too many agents', () => {
    expect(IncidentEventSchema.safeParse({ ...nearMiss, kind: 'fender_bender' }).success).toBe(
      false,
    );
    expect(IncidentEventSchema.safeParse({ ...nearMiss, cause: 'bad_luck' }).success).toBe(false);
    expect(IncidentEventSchema.safeParse({ ...nearMiss, agentIds: [1, 2, 3, 4, 5] }).success).toBe(
      false,
    );
  });

  it('start an incident at or before its events', () => {
    expect(IncidentEventSchema.safeParse({ ...nearMiss, incidentId: 21 }).success).toBe(false);
  });

  it('name a responder on calls, arrivals and clearances only', () => {
    const callWithout = { ...crashChain[1]!, responder: undefined };
    expect(issues(callWithout)).toEqual(['A call needs responder']);
    expect(issues({ ...nearMiss, responder: 'ambulance' })).toEqual([
      "A near_miss doesn't carry responder",
    ]);
  });

  it('match causes to kinds', () => {
    const [crash, call] = crashChain;
    expect(issues({ ...crash!, cause: 'medical_emergency' })).toEqual([
      "A crash can't be caused by medical_emergency",
    ]);
    const breakdown = { ...crash!, kind: 'breakdown', cause: 'speeding', agentIds: [31] };
    expect(
      issues({ ...breakdown, injury: undefined, speedKmh: undefined, limitKmh: undefined }),
    ).toEqual(["A breakdown can't be caused by speeding"]);
    // Rolling through a stop sign is a risky move: it can cause crashes and near-misses only.
    expect(issues({ ...crash!, cause: 'ran_stop_sign' })).toEqual([]);
    expect(issues({ ...nearMiss, cause: 'ran_stop_sign' })).toEqual([]);
    expect(
      issues({
        ...breakdown,
        cause: 'ran_stop_sign',
        injury: undefined,
        speedKmh: undefined,
        limitKmh: undefined,
      }),
    ).toEqual(["A breakdown can't be caused by ran_stop_sign"]);
    expect(issues({ ...call!, cause: 'medical_emergency', incidentId: 11 })).toEqual([
      'A call from a building names its zone',
    ]);
    expect(issues({ ...crash!, zoneId: 'plaza' })).toEqual([
      "A crash doesn't carry zoneId",
      'Only calls from buildings name a zone',
    ]);
  });

  it('need the agents and fields each kind relies on', () => {
    const [crash, , , onScene] = crashChain;
    expect(issues({ ...crash!, agentIds: [] })).toEqual(['A crash involves 2 to 4 agents']);
    expect(issues({ ...crash!, injury: undefined })).toEqual(['A crash needs injury']);
    expect(issues({ ...nearMiss, spareS: undefined })).toEqual(['A near_miss needs spareS']);
    expect(issues({ ...onScene!, responseS: undefined })).toEqual(['An on_scene needs responseS']);
    expect(issues({ ...onScene!, agentIds: [88, 89] })).toEqual(['An on_scene involves 1 agent']);
    expect(issues({ ...crash!, spareS: 1 })).toEqual(["A crash doesn't carry spareS"]);
  });

  it('name the risk-taker’s chaos type on crashes and near-misses only', () => {
    const [crash, call] = crashChain;
    expect(issues({ ...crash!, chaosType: 'red_light_runner' })).toEqual([]);
    const speeding = { ...nearMiss, cause: 'speeding', chaosType: 'speeder' };
    expect(issues(speeding)).toEqual([]);
    // Still optional: the worker fills it in A27.
    expect(issues(crash)).toEqual([]);
    expect(issues({ ...nearMiss, chaosType: 'lane_weaver' })).toEqual([
      'A jaywalker is not a chaos driver',
    ]);
    expect(issues({ ...call!, chaosType: 'red_light_runner' })).toEqual([
      "A call doesn't carry chaosType",
    ]);
    expect(IncidentEventSchema.safeParse({ ...crash!, chaosType: 'redLightRunner' }).success).toBe(
      false,
    );
  });

  it('match the chaos type to the cause, so the wrong character is never shown', () => {
    const [crash] = crashChain;
    const pairs = [
      ['ran_red_light', 'red_light_runner'],
      ['ran_stop_sign', 'red_light_runner'],
      ['unsafe_lane_change', 'lane_weaver'],
      ['speeding', 'speeder'],
      ['late_braking', 'distracted'],
      ['blocked_junction', 'blocker'],
    ] as const;
    for (const [cause, chaosType] of pairs) {
      expect(issues({ ...crash!, cause, chaosType }), cause).toEqual([]);
      expect(issues({ ...nearMiss, cause, chaosType }), cause).toEqual([]);
    }
    expect(issues({ ...crash!, cause: 'speeding', chaosType: 'red_light_runner' })).toEqual([
      "speeding is a speeder's move, not a red_light_runner's",
    ]);
    // A breakdown driver is a hazard, never the one taking the risk.
    expect(issues({ ...crash!, chaosType: 'breakdown' })).toEqual([
      "ran_red_light is a red_light_runner's move, not a breakdown's",
    ]);
  });

  it('chain: firsts start their incident, followers point back', () => {
    const [crash, call, , onScene] = crashChain;
    expect(issues({ ...crash!, id: 12 })).toEqual(['A crash starts its own incident']);
    expect(issues({ ...onScene!, incidentId: 15 })).toEqual([
      'An on_scene follows an earlier event of its incident',
    ]);
    expect(issues({ ...call!, incidentId: 11 })).toEqual([
      'A call follows an earlier event of its incident',
    ]);
  });
});

describe('frames with incidents', () => {
  it('carry the events since the previous frame, or nothing', () => {
    expect(FrameEventSchema.safeParse(frame).success).toBe(true);
    expect(FrameEventSchema.safeParse({ ...frame, incidents: [nearMiss] }).success).toBe(true);
    expect(FrameEventSchema.safeParse({ ...frame, incidents: [] }).success).toBe(false);
  });

  it('list them oldest first and none later than the frame', () => {
    const ordered = { ...frame, incidents: [...crashChain, nearMiss] };
    expect(FrameEventSchema.safeParse(ordered).success).toBe(true);
    const frameIssues = (value: unknown) => {
      const result = FrameEventSchema.safeParse(value);
      return result.success ? [] : result.error.issues.map((issue) => issue.message);
    };
    expect(frameIssues({ ...frame, incidents: [nearMiss, crashChain[0]] })).toEqual([
      'Incident events come oldest first',
    ]);
    expect(frameIssues({ ...frame, incidents: [crashChain[1], crashChain[1]] })).toEqual([
      'Incident events come oldest first',
    ]);
    expect(frameIssues({ ...frame, tick: 3999, incidents: [nearMiss] })).toEqual([
      'An incident event is no later than its frame',
    ]);
  });

  it('link an inspected agent to its incident', () => {
    const inspected = {
      type: 'inspected',
      requestId: 'i1',
      tick: 1000,
      result: {
        kind: 'agent',
        agentId: 72,
        activity: 'queued',
        reason: 'blocked_lane',
        incidentId: 10,
        stoppedS: 30,
      },
    };
    expect(FromWorkerMessageSchema.safeParse(inspected).success).toBe(true);
  });
});
