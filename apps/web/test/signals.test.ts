import { expect, it } from 'vitest';
import { balancedSignalPlan, g1TownNetwork } from '@gridlock/sim';
import {
  cycleSeconds,
  movePhase,
  phaseGroups,
  phaseMoves,
  presetPlan,
  protectedLeft,
  sameSignalPlan,
  signalApproaches,
  signalBatch,
  stepTiming,
  timingLimits,
  toggleMovement,
  validSignalPlan,
} from '../src/editor/signals';

const network = g1TownNetwork();
const id = 'n4_4';
const balanced = balancedSignalPlan(network, id);

it('adds one cycle up from every phase’s green, amber and all-red', () => {
  const sum = balanced.phases.reduce((s, p) => s + p.greenS + p.amberS + p.allRedS, 0);
  expect(cycleSeconds(balanced)).toBe(sum);
  const longer = presetPlan(network, id, 'left', balanced);
  // The leading left adds its own 8 + 3 + 1 seconds to the cycle.
  expect(cycleSeconds(longer)).toBe(sum + 12);
});

it('steps a phase’s times a second at a time and keeps them whole and inside their limits', () => {
  expect(stepTiming(27, 'greenS', 1)).toBe(28);
  expect(stepTiming(27, 'greenS', -5)).toBe(22);
  for (const key of Object.keys(timingLimits) as (keyof typeof timingLimits)[]) {
    const [min, max] = timingLimits[key];
    expect(stepTiming(min, key, -1)).toBe(min);
    expect(stepTiming(max, key, 1)).toBe(max);
    expect(stepTiming(min, key, 100)).toBe(max);
    expect(stepTiming(max, key, -100)).toBe(min);
  }
  // A time that isn't whole (from an imported map) comes to the next whole
  // second the way it is pressed, never two at once, either side of .5.
  expect(stepTiming(12.4, 'greenS', 1)).toBe(13);
  expect(stepTiming(12.6, 'greenS', 1)).toBe(13);
  expect(stepTiming(12.4, 'greenS', -1)).toBe(12);
  expect(stepTiming(12.6, 'greenS', -1)).toBe(12);
  // Whatever the steppers give, the plan stays one the worker's rules accept.
  const stepped = {
    ...balanced,
    phases: balanced.phases.map((phase) => ({
      ...phase,
      greenS: stepTiming(phase.greenS, 'greenS', -100),
      amberS: stepTiming(phase.amberS, 'amberS', 100),
      allRedS: stepTiming(phase.allRedS, 'allRedS', -100),
    })),
  };
  expect(validSignalPlan(stepped)).toBe(true);
});

it('says what a phase lets go, for its row’s name', () => {
  const [first] = balanced.phases;
  // A balanced plan's phases let each road do everything.
  expect(phaseMoves(first!)).toBe('all');
  expect(phaseMoves(protectedLeft('r'))).toBe('left');
  const noLeft = {
    ...first!,
    green: first!.green.map((green) => ({
      ...green,
      movements: green.movements.filter((movement) => movement !== 'left'),
    })),
  };
  expect(phaseMoves(noLeft)).toBe('through');
  const odd = { ...first!, green: [{ fromRoadId: 'r', movements: ['left', 'right'] as const }] };
  expect(
    phaseMoves({ ...odd, green: odd.green.map((g) => ({ ...g, movements: [...g.movements] })) }),
  ).toBe('mixed');
});

it('names a phase road by road, so it never says a road may do what it can’t', () => {
  const [first] = balanced.phases;
  const phase = (green: { fromRoadId: string; movements: ('left' | 'through' | 'right')[] }[]) => ({
    ...first!,
    green,
  });
  // Codex's cases: a left arrow for one road beside straight on and right for another…
  expect(
    phaseGroups(
      phase([
        { fromRoadId: 'a', movements: ['left'] },
        { fromRoadId: 'b', movements: ['through', 'right'] },
      ]),
    ),
  ).toEqual([
    { moves: 'left', movements: ['left'], roadIds: ['a'] },
    // Straight on with no left ("through"), its right turn allowed with it.
    { moves: 'through', movements: ['through', 'right'], roadIds: ['b'] },
  ]);
  // …and straight on for one, only right for the other: two groups, not "A & B through".
  expect(
    phaseGroups(
      phase([
        { fromRoadId: 'a', movements: ['through'] },
        { fromRoadId: 'b', movements: ['right'] },
      ]),
    ).map((group) => group.moves),
  ).toEqual(['through', 'mixed']);
  // Roads that may do the same are one group, whatever order their moves are listed in.
  expect(
    phaseGroups(
      phase([
        { fromRoadId: 'a', movements: ['right', 'through', 'left'] },
        { fromRoadId: 'b', movements: ['left', 'through', 'right'] },
      ]),
    ),
  ).toEqual([{ moves: 'all', movements: ['left', 'through', 'right'], roadIds: ['a', 'b'] }]);
});

it('builds only signal edits and leaves Balanced to the worker', () => {
  expect(signalBatch(network, id)).toEqual([{ op: 'setControl', nodeId: id, control: 'signal' }]);
  expect(signalBatch(network, id, balanced)[0]).toHaveProperty('signalPlan', balanced);
  for (const node of network.nodes.filter((node) => node.control !== 'signal'))
    expect(signalBatch(network, node.id, balanced)).toEqual([]);
  expect(signalBatch(network, 'missing')).toEqual([]);
});

it('composes presets with a leading left and preserves the main green', () => {
  const main = presetPlan(network, id, 'main', balanced);
  expect(main.phases.map((phase) => phase.greenS).sort()).toEqual([13, 27]);
  const left = presetPlan(network, id, 'left', main);
  expect(left.phases).toHaveLength(3);
  const arrow = left.phases.find((phase) => phase.greenS === 8)!;
  expect(arrow).toMatchObject({ amberS: 3, allRedS: 1 });
  expect(arrow.green.every((green) => green.movements.join() === 'left')).toBe(true);
  expect(left.phases.filter((phase) => phase !== arrow)).toEqual(main.phases);
  expect(presetPlan(network, id, 'left', left)).toEqual(left);
  expect(presetPlan(network, id, 'balanced', left)).toEqual(balanced);
});

it('validates timings, phase counts, empty greens and duplicate roads', () => {
  expect(validSignalPlan(balanced)).toBe(true);
  const phase = balanced.phases[0]!;
  for (const [key, min, max] of [
    ['greenS', 5, 90],
    ['amberS', 3, 6],
    ['allRedS', 0, 4],
  ] as const) {
    for (const value of [min, max])
      expect(
        validSignalPlan({ ...balanced, phases: [{ ...phase, [key]: value }, balanced.phases[1]!] }),
      ).toBe(true);
    for (const value of [min - 1, max + 1, min + 0.5, NaN])
      expect(
        validSignalPlan({ ...balanced, phases: [{ ...phase, [key]: value }, balanced.phases[1]!] }),
      ).toBe(false);
  }
  expect(validSignalPlan({ ...balanced, phases: [phase] })).toBe(false);
  for (const green of [
    [],
    [phase.green[0]!, phase.green[0]!],
    [{ ...phase.green[0]!, movements: [] }],
  ])
    expect(validSignalPlan({ ...balanced, phases: [{ ...phase, green }, phase] })).toBe(false);
});

it('toggles movements without mutating or duplicating approaches and creates protected lefts', () => {
  const phase = protectedLeft('road');
  expect(phase).toEqual({
    greenS: 8,
    amberS: 3,
    allRedS: 1,
    green: [{ fromRoadId: 'road', movements: ['left'] }],
  });
  const added = toggleMovement(phase, 'road', 'through');
  expect(added.green).toEqual([{ fromRoadId: 'road', movements: ['left', 'through'] }]);
  expect(toggleMovement(phase, 'road', 'left').green).toEqual([]);
  expect(phase.green[0]!.movements).toEqual(['left']);
});

it('moves phases without mutation and compares plans independent of green ordering', () => {
  const moved = movePhase(balanced, 0, 1);
  expect(moved.phases).toEqual([...balanced.phases].reverse());
  expect(movePhase(moved, 1, -1)).toEqual(balanced);
  expect(movePhase(balanced, 0, -1)).toBe(balanced);
  expect(sameSignalPlan(balanced, moved)).toBe(false);
  expect(
    sameSignalPlan(balanced, {
      ...balanced,
      phases: balanced.phases.map((phase) => ({
        ...phase,
        green: [...phase.green]
          .reverse()
          .map((green) => ({ ...green, movements: [...green.movements].reverse() })),
      })),
    }),
  ).toBe(true);
});

it('names incoming approaches by compass direction and omits outgoing one-way roads', () => {
  const approaches = signalApproaches(network, id);
  expect(approaches.map((item) => item.direction).sort()).toEqual([
    'east',
    'north',
    'south',
    'west',
  ]);
  const outgoing = approaches.find(({ road }) => road.fromNodeId === id)!.road;
  const oneWay = {
    ...network,
    roads: network.roads.map((road) =>
      road.id === outgoing.id ? { ...road, backward: [] } : road,
    ),
  };
  expect(signalApproaches(oneWay, id).map(({ road }) => road.id)).not.toContain(outgoing.id);
});
