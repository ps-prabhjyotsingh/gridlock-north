import { ScenarioSchema, type Edit } from '@gridlock/contracts';
import { describe, expect, it } from 'vitest';
import { elmvaleRushScenario } from '../src/levels';
import { Session } from '../src/session';

// The first level (A29). Each test plays the whole rush hour, about 8,400
// ticks with up to 700 cars: a second or two on a laptop, far longer on CI's
// shared runner.
//
// The sim is deterministic, so every figure the level was tuned on is pinned
// exactly: when a run ends, when the meter passes half, and each goal's value
// as the player sees it. A sim change that moves any of them fails here, and
// the level and these numbers are then retuned together.
const SLOW = 300_000;

/** A second lane each way on every road whose id matches. */
function widen(session: Session, roads: RegExp): number {
  const edits = session
    .network!.roads.filter((road) => roads.test(road.id))
    .flatMap((road): Edit[] => [
      { op: 'setLanes', roadId: road.id, direction: 'forward', lanes: [{}, {}] },
      { op: 'setLanes', roadId: road.id, direction: 'backward', lanes: [{}, {}] },
    ]);
  return session.edit(edits).cost;
}

/**
 * Play to the end. Times are sim seconds from the 7:00 start (15 game seconds
 * each: 600 is 9:30); `half` is when the meter first reached half, or null.
 */
function play(session: Session) {
  let half: number | null = null;
  const seconds = () => (session.sim.currentTick - session.warmupTicks) / 10;
  while (!session.ended) {
    session.step();
    if (half === null && session.gridlock >= 0.5) half = seconds();
  }
  const status = session.status();
  return {
    ended: status.ended!,
    seconds: seconds(),
    half,
    value: Object.fromEntries(status.goals.map((goal) => [goal.id, goal.value])),
    met: Object.fromEntries(status.goals.map((goal) => [goal.id, goal.met])),
  };
}

describe('Elmvale’s morning rush', () => {
  it('is a valid scenario with three goals and a budget', () => {
    const scenario = elmvaleRushScenario();
    const parsed = ScenarioSchema.safeParse(scenario);
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    expect(scenario.mode).toBe('campaign');
    expect(scenario.goals.map((goal) => [goal.kind, 'target' in goal && goal.target])).toEqual([
      ['max_trip_delay_share', 0.8],
      ['max_gridlock', 0.5],
      ['max_spend', 1_500_000],
    ]);
    expect(scenario.budget).toBe(2_500_000);
    // The arterials are one lane each way: that is the flaw.
    const { network } = scenario.map as {
      network: { roads: { class: string; forward: unknown[] }[] };
    };
    for (const road of network.roads.filter((r) => r.class === 'arterial')) {
      expect(road.forward).toHaveLength(1);
    }
  });

  it(
    'is lost to gridlock if the player does nothing, late enough to see it coming',
    () => {
      const result = play(new Session(elmvaleRushScenario()));
      // Half full at 8:54:15; lost at 9:16:15, with nearly fourteen minutes to go.
      expect(result).toEqual({
        ended: { reason: 'gridlock', stars: 0 },
        seconds: 545,
        half: 457,
        value: { trips: 1.002, calm: 1, thrift: 0 },
        met: { trips: false, calm: false, thrift: true },
      });
    },
    SLOW,
  );

  it(
    'is saved, with two stars, by a second lane on the four blocks at King & Main',
    () => {
      const session = new Session(elmvaleRushScenario());
      expect(widen(session, /^(h4_[34]|v[34]_4)$/)).toBe(700_000);
      // The meter stays under half, but trips take 85% longer than on empty roads.
      expect(play(session)).toEqual({
        ended: { reason: 'finished', stars: 2 },
        seconds: 600,
        half: null,
        value: { trips: 0.849, calm: 0.325, thrift: 700_000 },
        met: { trips: false, calm: true, thrift: true },
      });
    },
    SLOW,
  );

  it(
    'earns all three stars with a second lane along King St',
    () => {
      const session = new Session(elmvaleRushScenario());
      expect(widen(session, /^h4_/)).toBe(1_400_000);
      expect(play(session)).toEqual({
        ended: { reason: 'finished', stars: 3 },
        seconds: 600,
        half: null,
        value: { trips: 0.708, calm: 0.252, thrift: 1_400_000 },
        met: { trips: true, calm: true, thrift: true },
      });
    },
    SLOW,
  );

  it(
    'is still lost when the same money goes on the wrong four blocks',
    () => {
      const session = new Session(elmvaleRushScenario());
      // Main St south of King: $700,000, like the four blocks at the crossing.
      expect(widen(session, /^v[4567]_4$/)).toBe(700_000);
      // Half full at 9:02:45, lost at 9:17:00: no better than doing nothing.
      expect(play(session)).toEqual({
        ended: { reason: 'gridlock', stars: 0 },
        seconds: 548,
        half: 491,
        value: { trips: 0.97, calm: 1, thrift: 700_000 },
        met: { trips: false, calm: false, thrift: true },
      });
    },
    SLOW,
  );

  it(
    'has a few incidents for Gus to report: near-misses, then breakdowns as the rush peaks',
    () => {
      const session = new Session(elmvaleRushScenario());
      const started: { kind: string; seconds: number }[] = [];
      while (!session.ended) {
        session.step();
        for (const event of session.sim.takeIncidents()) {
          // An incident's first event starts its chain: its id is the incident's.
          if (event.id === event.incidentId) {
            started.push({
              kind: event.kind,
              seconds: (session.sim.currentTick - session.warmupTicks) / 10,
            });
          }
        }
      }
      expect(started.map((incident) => incident.kind)).toEqual([
        'near_miss',
        'near_miss',
        'near_miss',
        'breakdown',
        'near_miss',
        'breakdown',
      ]);
      // The first near-miss at 7:20 game time, the first breakdown just before 8:57.
      expect(started.map((incident) => incident.seconds).slice(0, 4)).toEqual([
        81.6, 387.1, 395, 466.9,
      ]);
    },
    SLOW,
  );
});
