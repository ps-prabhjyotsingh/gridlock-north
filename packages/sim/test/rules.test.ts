import { LaneSignal } from '@gridlock/contracts';
import { ON_V1, type RuleParams } from '@gridlock/rules';
import { describe, expect, it } from 'vitest';
import { Session } from '../src/session';
import { Simulation } from '../src/simulation';
import { buildSpikeGrid, spikeGridScenario } from '../src/spike-grid';

const graph = buildSpikeGrid();

function withRules(change: (pack: RuleParams) => RuleParams): RuleParams {
  return change(JSON.parse(JSON.stringify(ON_V1)) as RuleParams);
}

/** Right turns that enter a junction on red, and all entries, over 4 sim minutes. */
function rightsOnRed(rules: RuleParams): { rights: number; entries: number } {
  let rights = 0;
  let entries = 0;
  const sim = new Simulation(graph, 42, 1000, {
    rules,
    onLaneEnter: (e) => {
      const lane = graph.lanes[e.toLane]!;
      if (!lane.nodeId) return;
      entries++;
      if (e.signal === LaneSignal.red && lane.movement === 'right') rights++;
    },
  });
  for (let t = 0; t < 2400; t++) sim.step();
  return { rights, entries };
}

describe('road rules from the pack (A15)', () => {
  it('turns right on red under ON-v1, and waits for green where the pack bans it', () => {
    const allowed = rightsOnRed(ON_V1);
    expect(allowed.rights).toBeGreaterThan(20);
    const banned = rightsOnRed(
      withRules((pack) => ({
        ...pack,
        intersections: { ...pack.intersections, rightOnRed: 'banned' },
      })),
    );
    expect(banned.entries).toBeGreaterThan(1000);
    // Only cars already committed when amber turned red may still be turning.
    expect(banned.rights).toBeLessThan(allowed.rights / 10);
  });

  it('refuses rules it does not implement', () => {
    const left = withRules((pack) => ({ ...pack, drivingSide: 'left' }));
    expect(() => new Simulation(graph, 42, 10, { rules: left })).toThrow(
      `Rules pack "ON-v1": driving on the left isn't supported`,
    );
    const mph = withRules((pack) => ({ ...pack, speedUnit: 'mph' }));
    expect(() => new Simulation(graph, 42, 10, { rules: mph })).toThrow('speeds in mph');
  });

  it('loads the pack a scenario names, and refuses one it does not know', () => {
    expect(new Session(spikeGridScenario()).sim.rules).toBe(ON_V1);
    const quebec = { ...spikeGridScenario(), rulesPackId: 'QC-v1' };
    expect(() => new Session(quebec)).toThrow('Unknown rules pack "QC-v1"');
  });
});
