import type { IncidentEvent, LaneGraph } from '@gridlock/contracts';
import { describe, expect, it } from 'vitest';
import {
  MAX_INCIDENTS,
  goingOn,
  incidentsGoingOn,
  logIncidents,
  newIncidents,
  type EventClock,
  type Incident,
} from '../src/editor/incident-log';
import { incidentView, incidentViews, incidentWhy } from '../src/editor/incidents';
import type { EditorMap } from '../src/editor/selection';

// The incident list's words (B29): the sim's events, kept together by
// incident, named by where they happened.

const road = (id: string, from: string, to: string, name?: string) => ({
  id,
  class: 'arterial' as const,
  speedLimitKmh: 50,
  fromNodeId: from,
  toNodeId: to,
  laneWidthM: 3.5,
  forward: [{}],
  backward: [{}],
  ...(name ? { name } : {}),
});
const node = (id: string, x: number, y: number) => ({
  id,
  position: [x, y] as [number, number],
  control: 'signal' as const,
});
const map = {
  graph: {
    lanes: [],
    roads: [],
    nodes: [],
    zones: [
      {
        id: 'hospital',
        name: 'Elmvale General',
        landUse: 'hospital',
        polygon: [],
        population: 0,
        jobs: 9,
      },
      { id: 'homes', landUse: 'residential', polygon: [], population: 9, jobs: 0 },
    ],
  } as unknown as LaneGraph,
  network: {
    version: 1,
    bounds: { minX: -300, minY: -300, maxX: 300, maxY: 300 },
    nodes: [node('c', 0, 0), node('w', -200, 0), node('n', 0, -200), node('x', 150, 150)],
    roads: [
      road('king-w', 'w', 'c', 'King St'),
      road('main-n', 'c', 'n', 'Main St'),
      road('lane', 'c', 'x'),
    ],
    zones: [],
  },
} as unknown as EditorMap;

let nextId = 0;
const event = (
  more: Partial<IncidentEvent> & Pick<IncidentEvent, 'kind' | 'cause'>,
): IncidentEvent => ({
  id: nextId++,
  incidentId: 1,
  tick: 100,
  x: 10,
  y: 20,
  agentIds: [],
  ...more,
});
/** 7:39 AM on the game clock. */
const AT = 7 * 3600 + 39 * 60;
/** The frame that brought a batch: at `clockS`, on tick 100 (the events' own tick unless they say), 15 game seconds a sim second. */
const frame = (clockS: number, more: Partial<EventClock> = {}): EventClock => ({
  clockS,
  tick: 100,
  clockScale: 15,
  ...more,
});

describe('the run’s log of incidents', () => {
  it('keeps the events of one incident together, oldest first, and incidents in the order they began', () => {
    const crash = event({ kind: 'crash', cause: 'ran_red_light', incidentId: 4 });
    const miss = event({ kind: 'near_miss', cause: 'speeding', incidentId: 5 });
    const call = event({
      kind: 'call',
      cause: 'ran_red_light',
      incidentId: 4,
      responder: 'tow_truck',
    });
    let log = logIncidents([], [crash, miss], frame(AT));
    log = logIncidents(log, [call], frame(AT + 30));
    expect(log.map((incident) => incident.id)).toEqual([4, 5]);
    expect(log[0]!.events.map((item) => item.event.kind)).toEqual(['crash', 'call']);
    expect(log[0]!.events[1]!.clockS).toBe(AT + 30);
  });

  it('times each event by its own tick, not by the frame that brought it', () => {
    // A frame at tick 100 brings an event of tick 90: a sim second earlier, 15 game seconds.
    const early = event({
      kind: 'breakdown',
      cause: 'mechanical_failure',
      tick: 90,
      incidentId: 7,
    });
    const now = event({ kind: 'near_miss', cause: 'speeding', tick: 100, incidentId: 8 });
    const log = logIncidents([], [early, now], frame(AT));
    expect(log.map((incident) => incident.events[0]!.clockS)).toEqual([AT - 15, AT]);
  });

  it('leaves out what happened in the warm-up, before the run starts', () => {
    const start = 7 * 3600;
    const before = event({
      kind: 'breakdown',
      cause: 'mechanical_failure',
      tick: 10,
      incidentId: 9,
    });
    const after = event({ kind: 'near_miss', cause: 'speeding', tick: 100, incidentId: 10 });
    // The first frame of the run, at 7:00 on tick 100: tick 10 was 6:37:30.
    const log = logIncidents([], [before, after], frame(start, { startS: start }));
    expect(log.map((incident) => incident.id)).toEqual([10]);
  });

  it('keeps the newest incidents only, past a run’s worth', () => {
    const many = Array.from({ length: MAX_INCIDENTS + 5 }, (_, k) =>
      event({ kind: 'near_miss', cause: 'speeding', incidentId: 100 + k }),
    );
    const log = logIncidents([], many, frame(AT));
    expect(log).toHaveLength(MAX_INCIDENTS);
    expect(log[0]!.id).toBe(105);
  });

  it('is a new list when something is added, the same one when nothing is, and never holds an event twice', () => {
    const crash = event({ kind: 'crash', cause: 'ran_red_light' });
    const first = logIncidents([], [crash], frame(AT));
    expect(logIncidents(first, [], frame(AT))).toBe(first);
    // A frame seen twice adds nothing, and the list is the same one.
    expect(logIncidents(first, [crash], frame(AT + 5))).toBe(first);
    expect(first[0]!.events).toHaveLength(1);
    // The earlier list is untouched.
    const more = logIncidents(
      first,
      [event({ kind: 'cleared', cause: 'ran_red_light' })],
      frame(AT + 60),
    );
    expect(first[0]!.events).toHaveLength(1);
    expect(more[0]!.events).toHaveLength(2);
  });
});

describe('what is still going on', () => {
  const one = (kind: IncidentEvent['kind'], cause: IncidentEvent['cause']): Incident => ({
    id: 1,
    events: [{ clockS: AT, event: event({ kind, cause }) }],
  });

  it('is never a near-miss: it is over as it happens', () => {
    expect(goingOn(one('near_miss', 'speeding'))).toBe(false);
  });

  it('is a crash or a breakdown until its all-clear, however long the tow truck takes (A19)', () => {
    for (const [kind, cause] of [
      ['crash', 'ran_red_light'],
      ['breakdown', 'mechanical_failure'],
    ] as const) {
      const incident = one(kind, cause);
      expect(goingOn(incident)).toBe(true);
      incident.events.push({ clockS: AT + 1800, event: event({ kind: 'cleared', cause }) });
      expect(goingOn(incident)).toBe(false);
    }
  });

  it('counts for Gus’s pose, and his badge counts what began since the list was last open', () => {
    const log: Incident[] = [
      { ...one('crash', 'ran_red_light'), id: 1 },
      { ...one('near_miss', 'speeding'), id: 2 },
      { ...one('breakdown', 'mechanical_failure'), id: 3 },
    ];
    expect(incidentsGoingOn(log)).toBe(2);
    log[2]!.events.push({
      clockS: AT + 600,
      event: event({ kind: 'cleared', cause: 'mechanical_failure' }),
    });
    expect(incidentsGoingOn(log)).toBe(1);
    expect(newIncidents(log, -1)).toBe(3);
    expect(newIncidents(log, 2)).toBe(1);
    expect(newIncidents(log, 3)).toBe(0);
  });
});

describe('an incident in words', () => {
  const crashLog = (cleared: boolean): Incident => ({
    id: 1,
    events: [
      {
        clockS: AT,
        event: event({
          kind: 'crash',
          cause: 'ran_red_light',
          nodeId: 'c',
          laneIds: ['a', 'b'],
          injury: true,
          speedKmh: 61.4,
          limitKmh: 50,
          chaosType: 'red_light_runner',
        }),
      },
      {
        clockS: AT + 20,
        event: event({ kind: 'call', cause: 'ran_red_light', responder: 'ambulance' }),
      },
      {
        clockS: AT + 20,
        event: event({ kind: 'call', cause: 'ran_red_light', responder: 'tow_truck' }),
      },
      {
        clockS: AT + 85,
        event: event({
          kind: 'on_scene',
          cause: 'ran_red_light',
          responder: 'ambulance',
          responseS: 65,
        }),
      },
      ...(cleared
        ? [
            {
              clockS: AT + 400,
              event: event({ kind: 'cleared', cause: 'ran_red_light', laneIds: [] }),
            },
          ]
        : []),
    ],
  });
  it('is named by its junction’s two biggest roads, with the time it began', () => {
    const view = incidentView(crashLog(false), map)!;
    expect(view.kind).toBe('crash');
    expect(view.place).toBe('King St & Main St');
    expect(view.title).toBe('Crash · King St & Main St · 7:39 AM');
    expect(view.at).toEqual([10, 20]);
    expect(view.cleared).toBe(false);
  });

  it('says why in a plain sentence, and what is known: lanes blocked, someone hurt, the speed', () => {
    const view = incidentView(crashLog(false), map)!;
    expect(view.why).toBe('A driver ran a red light at King St & Main St.');
    expect(view.facts).toEqual(['2 lanes blocked', 'Someone hurt', 'doing 61 in a 50']);
  });

  it('has a row for each event: when, what, and who came', () => {
    const view = incidentView(crashLog(true), map)!;
    expect(view.rows.map((row) => `${row.time} · ${row.kind} · ${row.text}`)).toEqual([
      '7:39 AM · Crash · 2 lanes blocked · Someone hurt',
      '7:39 AM · Call · Ambulance called',
      '7:39 AM · Call · Tow truck called',
      '7:40 AM · On scene · Ambulance · response 1:05',
      '7:45 AM · Cleared · Cleared at King St & Main St',
    ]);
  });

  it('no longer says lanes are blocked once it is cleared', () => {
    const view = incidentView(crashLog(true), map)!;
    expect(view.cleared).toBe(true);
    expect(view.facts).toEqual(['Someone hurt', 'doing 61 in a 50']);
  });

  it('names a road, and says how close a near-miss was (over as it happened)', () => {
    const miss: Incident = {
      id: 2,
      events: [
        {
          clockS: AT,
          event: event({
            kind: 'near_miss',
            cause: 'speeding',
            roadId: 'king-w',
            spareS: 0.84,
            speedKmh: 78,
            limitKmh: 50,
          }),
        },
      ],
    };
    const view = incidentView(miss, map)!;
    expect(view.title).toBe('Near-miss · King St · 7:39 AM');
    expect(view.why).toBe('A driver was going too fast to stop on King St, doing 78 in a 50.');
    expect(view.facts).toEqual(['0.8 s to spare', 'doing 78 in a 50']);
    expect(view.rows[0]!.text).toBe('0.8 s to spare');
    expect(view.cleared).toBe(true);
  });

  it('names a building for a call from one, and falls back to plain words where nothing has a name', () => {
    const call = event({
      kind: 'call',
      cause: 'medical_emergency',
      zoneId: 'hospital',
      responder: 'ambulance',
    });
    expect(incidentWhy(call, map)).toBe('Someone at Elmvale General needed an ambulance.');
    const unnamed = event({
      kind: 'call',
      cause: 'building_fire',
      zoneId: 'homes',
      responder: 'fire_truck',
    });
    expect(incidentWhy(unnamed, map)).toBe("There's a fire at a building.");
    const lane = event({
      kind: 'breakdown',
      cause: 'mechanical_failure',
      roadId: 'lane',
      laneIds: ['a'],
    });
    expect(incidentWhy(lane, map)).toBe('A car broke down on the road.');
    expect(incidentView({ id: 9, events: [{ clockS: AT, event: lane }] }, map)!.facts).toEqual([
      '1 lane blocked',
    ]);
    // Before the map is in, everything is in plain words.
    expect(
      incidentWhy(event({ kind: 'crash', cause: 'blocked_junction', nodeId: 'c' }), null),
    ).toBe('A driver entered a junction with no room past it and blocked it.');
  });

  it('reads right when the event leaves out what it may: no junction, no speeds', () => {
    // A red light or a stop sign happens at a junction, even one the event doesn't name.
    expect(
      incidentWhy(event({ kind: 'near_miss', cause: 'ran_red_light', roadId: 'king-w' }), map),
    ).toBe('A driver ran a red light at a junction.');
    expect(incidentWhy(event({ kind: 'near_miss', cause: 'ran_stop_sign' }), map)).toBe(
      'A driver rolled through the stop sign at a junction.',
    );
    // Speeding with no speeds says so without numbers, never "doing 0 in a 0".
    expect(
      incidentWhy(event({ kind: 'near_miss', cause: 'speeding', roadId: 'king-w' }), map),
    ).toBe('A driver was going too fast to stop on King St.');
  });

  it('is none for an incident with no events', () => {
    expect(incidentView({ id: 3, events: [] }, map)).toBeNull();
  });
});

describe('the list', () => {
  const log: Incident[] = [
    {
      id: 1,
      events: [
        { clockS: AT, event: event({ kind: 'crash', cause: 'speeding', roadId: 'king-w' }) },
      ],
    },
    {
      id: 2,
      events: [
        {
          clockS: AT + 60,
          event: event({ kind: 'breakdown', cause: 'mechanical_failure', roadId: 'lane' }),
        },
        { clockS: AT + 300, event: event({ kind: 'cleared', cause: 'mechanical_failure' }) },
      ],
    },
    { id: 3, events: [] },
  ];

  it('has the newest incident first, and leaves out one with nothing in it', () => {
    expect(incidentViews(log, map).map((view) => view.id)).toEqual([2, 1]);
  });
});
