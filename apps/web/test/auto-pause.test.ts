import { expect, it } from 'vitest';
import {
  chooseSpeed,
  chooseTool,
  closeBuild,
  initialBuildState,
  openBuild,
  type BuildState,
} from '../src/editor/auto-pause';

// Build and the clock (05-interactions.md › What auto-pauses).

const running: BuildState = { ...initialBuildState, speed: 4 };
const open = openBuild(running);
const withRoads = chooseTool(running, 'roads');
const cases: { name: string; actual: BuildState; expected: BuildState }[] = [
  {
    name: 'opening Build pauses and remembers the speed',
    actual: open,
    expected: { building: true, tool: null, speed: 0, restoreSpeed: 4 },
  },
  { name: 'Done goes back to that speed', actual: closeBuild(open), expected: running },
  {
    name: 'opening Build when it is open changes nothing',
    actual: openBuild(open),
    expected: open,
  },
  {
    name: 'picking a tool opens Build, paused',
    actual: withRoads,
    expected: { building: true, tool: 'roads', speed: 0, restoreSpeed: 4 },
  },
  {
    name: 'picking the tool in hand puts it down and leaves Build open, still paused',
    actual: chooseTool(withRoads, 'roads'),
    expected: open,
  },
  { name: 'so does picking none', actual: chooseTool(withRoads, null), expected: open },
  {
    name: 'switching tools keeps the remembered speed',
    actual: chooseTool(withRoads, 'lanes'),
    expected: { building: true, tool: 'lanes', speed: 0, restoreSpeed: 4 },
  },
  {
    name: 'Done puts the tool down too',
    actual: closeBuild(withRoads),
    expected: running,
  },
  {
    name: 'a speed chosen by hand while building stands after Done',
    actual: closeBuild(chooseSpeed(withRoads, 2)),
    expected: { building: false, tool: null, speed: 2, restoreSpeed: null },
  },
  {
    name: 'so does a pause chosen by hand',
    actual: closeBuild(chooseSpeed(withRoads, 0)),
    expected: { building: false, tool: null, speed: 0, restoreSpeed: null },
  },
  {
    name: 'picking another tool does not pause a game the player set running',
    actual: chooseTool(chooseSpeed(withRoads, 1), 'intersections'),
    expected: { building: true, tool: 'intersections', speed: 1, restoreSpeed: null },
  },
  {
    name: 'Build opened while paused stays paused after Done',
    actual: closeBuild(chooseTool(chooseSpeed(running, 0), 'signals')),
    expected: { building: false, tool: null, speed: 0, restoreSpeed: null },
  },
  {
    name: 'each time Build opens it remembers the speed of that time',
    actual: openBuild(closeBuild(chooseSpeed(withRoads, 2))),
    expected: { building: true, tool: null, speed: 0, restoreSpeed: 2 },
  },
];
it.each(cases)('$name', ({ actual, expected }) => {
  expect(actual).toEqual(expected);
});
