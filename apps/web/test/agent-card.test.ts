import { AgentKind, type InspectedAgent } from '@gridlock/contracts';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AgentCard } from '../src/editor/AgentCard';
import { agentSentence, agentStopped, agentTitle, tripView } from '../src/editor/agent-card';
import { t, words as en } from '../src/i18n/play';
import { nearestAgent, pickBeforeMap, type Agent } from '../src/rendering/frames';

// A tapped car or walker's card (B27; 03-components.md › Vehicle / walker card).

const car = (id: number, x: number, y: number): Agent =>
  ({ id, x, y, heading: 0, speed: 0, kind: AgentKind.car, flags: 0, emote: 0 }) as Agent;

describe('picking a car with a tap', () => {
  const cars = [car(7, 100, 100), car(3, 110, 100), car(9, 300, 300)];

  it('picks the nearest one within reach of the tap', () => {
    expect(nearestAgent(cars, [102, 101], 12)?.id).toBe(7);
    expect(nearestAgent(cars, [108, 99], 12)?.id).toBe(3);
  });

  it('picks nothing when none is within reach, so the tap goes to the road or junction', () => {
    expect(nearestAgent(cars, [200, 200], 12)).toBeNull();
    expect(nearestAgent([], [0, 0], 12)).toBeNull();
    // Exactly at the edge of reach counts; just past it doesn't.
    expect(nearestAgent(cars, [100, 112], 12)?.id).toBe(7);
    expect(nearestAgent(cars, [100, 112.01], 12)).toBeNull();
  });

  it('settles a tie on the lower id, whatever order the frame lists them in', () => {
    expect(nearestAgent(cars, [105, 100], 12)?.id).toBe(3);
    expect(nearestAgent([...cars].reverse(), [105, 100], 12)?.id).toBe(3);
  });
});

describe('what a tap picks before the roads get it', () => {
  // A jammed junction at (100, 100): cars queued around it, and its hint pin drawn just above.
  const cars = [car(1, 96, 100), car(2, 100, 108), car(3, 140, 100)];
  const on = {
    agents: cars,
    reach: 12,
    pins: [{ nodeId: 'j', at: [100, 96] as const }],
    pinRadius: 8,
    junction: [100, 100] as const,
  };

  it('gives a tap on a hint pin to its junction, whatever stands there', () => {
    // Nearer car 1 than the pin's middle, and still the pin's: the pin is how a jammed junction's card is reached.
    expect(pickBeforeMap([97, 99], on)).toEqual({ pin: 'j' });
    expect(pickBeforeMap([100, 96], { ...on, junction: null })).toEqual({ pin: 'j' });
  });

  it('picks a car away from the pin, when the tap is nearer it than the junction’s middle', () => {
    // No pin on this junction. Just beside car 2, south of the middle.
    const plain = { ...on, pins: [] };
    expect(pickBeforeMap([101, 109], plain)).toEqual({ agent: cars[1] });
    // On the middle of the junction: the junction's, though car 1 is within reach.
    expect(pickBeforeMap([100, 100], plain)).toBeNull();
    // Half way between the middle and car 1: the junction's on a tie.
    expect(pickBeforeMap([98, 100], plain)).toBeNull();
  });

  it('picks a car on a road, where the map would pick no junction', () => {
    expect(pickBeforeMap([141, 101], { ...on, junction: null })).toEqual({ agent: cars[2] });
  });

  it('leaves the tap to the map where there is no pin and no car in reach', () => {
    expect(pickBeforeMap([200, 200], { ...on, junction: null })).toBeNull();
  });

  it('reaches a pin by the larger of its own size and a touch target', () => {
    const small = { ...on, agents: [], pinRadius: 4 };
    // 10 from the pin's middle: outside the pin as drawn, inside a touch target.
    expect(pickBeforeMap([110, 96], small)).toEqual({ pin: 'j' });
    expect(pickBeforeMap([113, 96], small)).toBeNull();
  });
});

describe('what the card says', () => {
  it('titles the card with what was tapped, and calls an unknown kind a car', () => {
    expect(agentTitle(AgentKind.car)).toBe('Car');
    expect(agentTitle(AgentKind.pedestrian)).toBe('Walker');
    expect(agentTitle(AgentKind.towTruck)).toBe('Tow truck');
    expect(agentTitle(99)).toBe('Car');
  });

  it('says what it is doing, and why where the sim gives a reason', () => {
    expect(agentSentence({ activity: 'driving' })).toBe('Driving.');
    expect(agentSentence({ activity: 'waiting_at_signal', reason: 'red_light' })).toBe(
      'Waiting at a light because the light is red.',
    );
    expect(agentSentence({ activity: 'giving_way', reason: 'pedestrian' })).toBe(
      'Giving way to someone crossing.',
    );
    expect(agentSentence({ activity: 'queued', reason: 'traffic_ahead' })).toBe(
      'In a queue behind slow traffic.',
    );
  });

  it('has words for every activity and reason the contract names', () => {
    const keys = Object.keys(en);
    // The contract's lists, by the number of each: a new one must get its words.
    expect(keys.filter((key) => key.startsWith('agent.activity.'))).toHaveLength(22);
    expect(keys.filter((key) => key.startsWith('agent.reason.'))).toHaveLength(18);
  });

  it('says how long it has stood still, once that is a second', () => {
    expect(agentStopped(0)).toBeNull();
    expect(agentStopped(0.9)).toBeNull();
    expect(agentStopped(45.2)).toBe('Stopped 0:45');
    expect(agentStopped(100)).toBe('Stopped 1:40');
  });

  it('sets a trip against its empty-road time: the time past it is time stuck', () => {
    const trip = { purpose: 'commute', mode: 'car', fromZoneId: 'a', toZoneId: 'b' } as const;
    const stuck = tripView({ ...trip, elapsedS: 250, emptyRoadS: 150 });
    expect(stuck).toEqual({
      purpose: 'Commute',
      elapsed: '4:10',
      empty: '2:30',
      stuck: '1:40',
      emptyShare: 0.6,
    });
    // Not yet as long as the empty-road time: nothing is stuck, and the bar is all empty-road time.
    const early = tripView({ ...trip, elapsedS: 40, emptyRoadS: 150 });
    expect(early.stuck).toBeNull();
    expect(early.emptyShare).toBe(1);
    // Just set off.
    expect(tripView({ ...trip, elapsedS: 0, emptyRoadS: 150 }).emptyShare).toBe(1);
  });
});

describe('the card', () => {
  const answer: InspectedAgent = {
    kind: 'agent',
    agentId: 12,
    activity: 'queued',
    reason: 'traffic_ahead',
    causeAgentId: 31,
    stoppedS: 45,
    trip: {
      purpose: 'school',
      mode: 'car',
      fromZoneId: 'a',
      toZoneId: 'b',
      elapsedS: 250,
      emptyRoadS: 150,
    },
  };
  const render = (now: InspectedAgent | 'gone' | null) =>
    renderToStaticMarkup(
      createElement(AgentCard, { now, onShow: () => undefined, onClose: () => undefined }),
    );

  it('shows rows until the sim has answered, and says so, with Close, when the car has gone', () => {
    expect(render(null)).toContain('class="card-skeleton"');
    expect(render('gone')).toContain(t('agent.gone'));
    expect(render('gone')).toContain(`<button>${t('editor.close')}</button>`);
  });

  it('says what the car is doing, how long it has stopped, who it waits for and how its trip goes', () => {
    const markup = render(answer);
    expect(markup).toContain('In a queue behind slow traffic.');
    expect(markup).toContain('Stopped 0:45');
    expect(markup).toContain(t('agent.showWho'));
    expect(markup).toContain('School run');
    expect(markup).toContain('4:10 so far');
    expect(markup).toContain('2:30 if the roads were empty');
    expect(markup).toContain('1:40 stuck');
    expect(markup).toContain('data-part="empty" style="flex-grow:0.6"');
  });

  it('leaves out what there is none of: nobody to wait for, no trip, no record', () => {
    const markup = render({ kind: 'agent', agentId: 5, activity: 'responding', stoppedS: 0 });
    expect(markup).toContain('On the way to a call.');
    expect(markup).not.toContain(t('agent.showWho'));
    expect(markup).not.toContain('class="trip"');
    expect(markup).not.toContain('why-tags');
  });

  it('names a spotted chaos driver and gives its record', () => {
    const markup = render({
      ...answer,
      chaos: { type: 'red_light_runner', redsRun: 2, stopSignsRolled: 0, nearMisses: 1 },
    });
    expect(markup).toContain('Spotted: Amber Gambler');
    // Counts after their names, so one of anything reads as well as two.
    expect(markup).toContain('Red lights run: 2 · Stop signs rolled: 0 · Near-misses: 1');
  });

  it('shows its picture, and for one in an incident a way to see what happened', () => {
    const plain = render(answer);
    // A 60 × 46 tile in its body colour on the map, hidden from screen readers.
    expect(plain).toContain('class="vehicle-tile" viewBox="0 0 60 46"');
    expect(plain).toContain('aria-hidden="true"');
    expect(plain).not.toContain(t('agent.incidentShow'));
    const markup = renderToStaticMarkup(
      createElement(AgentCard, {
        now: { ...answer, incidentId: 4 },
        kind: AgentKind.truck,
        onShow: () => undefined,
        onIncident: () => undefined,
        onClose: () => undefined,
      }),
    );
    expect(markup).toContain(t('agent.incident'));
    expect(markup).toContain(`>${t('agent.incidentShow')}</button>`);
    // A truck is longer than a car.
    expect(markup).toContain('width="48"');
  });
});
