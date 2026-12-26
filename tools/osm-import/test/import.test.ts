import { describe, expect, it } from 'vitest';
import { buildLaneGraph } from '@gridlock/sim';
import { Drawing, tee } from './helpers';

describe('streets', () => {
  it('cuts streets at junctions and at the map’s edge', () => {
    const result = new Drawing()
      .node(1, -100, 500)
      .node(2, 500, 500)
      .node(3, 800, 500)
      .node(4, 500, 800)
      .way(10, [1, 2, 3], { name: 'Main St', highway: 'tertiary' })
      .way(11, [2, 4])
      .import();
    expect(result.roads).toHaveLength(3);
    expect(result.gateways.map(({ nodeId, road }) => [nodeId, road.id])).toEqual([
      ['e2-1', 'e2-1_n2'],
    ]);
    const edge = result.map.network.nodes.find((n) => n.id === 'e2-1')!;
    expect(edge.position[0]).toBeCloseTo(0, 1);
    expect(edge.position[1]).toBeCloseTo(500, 1);
  });

  it('leaves out highways, ramps and private streets', () => {
    const result = tee()
      .node(5, 900, 200)
      .way(12, [3, 5], { highway: 'motorway' })
      .way(13, [3, 5], { highway: 'secondary_link' })
      .way(14, [3, 5], { access: 'private' })
      .import();
    expect(result.roads).toHaveLength(3);
    expect(result.kinds('note')).toEqual(
      expect.arrayContaining(['Highways and ramps left out', 'Private streets left out']),
    );
  });

  it('drops a side street the edge cuts short, but keeps a main street', () => {
    const edge = (highway: string) =>
      new Drawing()
        .node(1, 200, 500)
        .node(2, 980, 500)
        .node(3, 1100, 500)
        .node(4, 980, 800)
        .way(10, [1, 2], { highway })
        .way(11, [2, 3], { highway })
        .way(12, [2, 4])
        .import();
    expect(edge('residential').gateways).toHaveLength(0);
    expect(edge('secondary').gateways).toHaveLength(1);
  });

  it('leaves out streets that join the rest only outside the map', () => {
    const result = tee().node(5, 100, 100).node(6, 300, 100).way(12, [5, 6]).import();
    expect(result.roads).toHaveLength(3);
    expect(result.kinds('note')).toContain('Streets cut off from the rest');
  });

  it('joins pieces split mid-street, and splits where the limit changes for good', () => {
    const pieces = (maxspeed: string) =>
      new Drawing()
        .node(1, 200, 500)
        .node(2, 500, 500)
        .node(3, 800, 500)
        .way(10, [1, 2], { name: 'Main St', maxspeed: '50' })
        .way(11, [3, 2], { name: 'Main St', maxspeed })
        .import().roads;
    expect(pieces('50')).toHaveLength(1);
    expect(pieces('40').map((road) => road.speedLimitKmh)).toEqual([50, 40]);
  });

  it('gives an untagged piece its neighbour’s lanes, not the class default', () => {
    const result = new Drawing()
      .node(1, 200, 500)
      .node(2, 500, 500)
      .node(3, 800, 500)
      .way(10, [1, 2], { name: 'Queen St', highway: 'secondary', lanes: '2' })
      .way(11, [2, 3], { name: 'Queen St', highway: 'secondary' })
      .import();
    expect(result.roads).toHaveLength(1);
    expect(result.roads[0]!.forward).toHaveLength(1);
  });

  it('turns a street that only runs against its way into forward lanes', () => {
    const road = tee({}, { oneway: '-1', lanes: '1' }).import().road(2, 4);
    expect([road.fromNodeId, road.toNodeId]).toEqual(['n4', 'n2']);
    expect([road.forward.length, road.backward.length]).toEqual([1, 0]);
  });

  it('gives a crescent back to the same junction a node half way', () => {
    const result = tee().node(5, 900, 400).node(6, 900, 600).way(12, [3, 5, 6, 3]).import();
    expect(result.roads.filter((r) => [r.fromNodeId, r.toNodeId].includes('n3'))).toHaveLength(3);
  });

  it('flags a street that passes over another', () => {
    const result = tee()
      .node(5, 700, 500)
      .node(6, 650, 300)
      .node(7, 650, 800)
      .node(8, 500, 300)
      .way(12, [2, 8])
      .way(13, [8, 6, 7], { bridge: 'yes', layer: '1' })
      .import();
    expect(result.kinds('check')).toContain('A road over another');
  });
});

describe('junctions', () => {
  it('merges two that are under 10 m apart', () => {
    const merged = new Drawing()
      .node(1, 200, 500)
      .node(2, 500, 500)
      .node(5, 508, 500)
      .node(3, 800, 500)
      .node(4, 500, 800)
      .node(6, 508, 200)
      .way(10, [1, 2, 5, 3], { name: 'Main St' })
      .way(11, [2, 4])
      .way(12, [5, 6])
      .import();
    expect(merged.roads).toHaveLength(4);
    expect(merged.kinds('check')).toContain('Junctions merged');
    expect(merged.node(2).position[0]).toBeCloseTo(504, 0);
  });

  it('merges two that leave no room for a car, and never leaves under 10 m of lane', () => {
    const result = new Drawing()
      .node(1, 200, 500)
      .node(2, 500, 500)
      .node(5, 522, 500)
      .node(3, 800, 500)
      .node(4, 500, 800)
      .node(6, 522, 200)
      .way(10, [1, 2, 5, 3], { name: 'Main St' })
      .way(11, [2, 4])
      .way(12, [5, 6])
      .import();
    expect(result.roads).toHaveLength(4);
    expect(result.kinds('check')).toContain('Junctions merged');
  });

  it('makes one roundabout of a ring', () => {
    const result = new Drawing()
      .node(1, 485, 500)
      .node(2, 500, 485)
      .node(3, 515, 500)
      .node(4, 500, 515)
      .node(5, 200, 500)
      .node(6, 500, 200)
      .node(7, 800, 500)
      .way(10, [1, 4, 3, 2, 1], { junction: 'roundabout' })
      .way(11, [5, 1])
      .way(12, [6, 2])
      .way(13, [7, 3])
      .import();
    expect(result.roads).toHaveLength(3);
    const node = result.map.network.nodes.find((n) => n.id === 'ring10')!;
    expect(node.control).toBe('roundabout');
    expect(node.position[0]).toBeCloseTo(500, 0);
  });
});

describe('turn lanes', () => {
  /** Main St widening by a lane for its last 50 m before Side St. */
  const widening = (extra: Record<string, string>) =>
    new Drawing()
      .node(1, 200, 500)
      .node(5, 450, 500)
      .node(2, 500, 500)
      .node(3, 800, 500)
      .node(4, 500, 800)
      .way(10, [1, 5], { name: 'Main St', lanes: '2' })
      .way(12, [5, 2], { name: 'Main St', ...extra })
      .way(13, [2, 3], { name: 'Main St', lanes: '2' })
      .way(11, [2, 4])
      .import();

  it('makes a turn bay of a lane added before a junction', () => {
    const result = widening({
      lanes: '3',
      'lanes:forward': '2',
      'lanes:backward': '1',
      'turn:lanes:forward': '|right',
    });
    expect(result.roads).toHaveLength(3);
    expect(result.arriving(1, 2)).toEqual(['through', 'right@50']);
  });

  it('puts bays on both sides of a wide approach', () => {
    const result = new Drawing()
      .node(1, 200, 500)
      .node(5, 440, 500)
      .node(2, 500, 500)
      .node(3, 800, 500)
      .node(4, 500, 800)
      .node(6, 500, 200)
      .way(10, [1, 5], { name: 'Main St', lanes: '4' })
      .way(12, [5, 2], {
        name: 'Main St',
        lanes: '6',
        'lanes:forward': '4',
        'lanes:backward': '2',
        'turn:lanes:forward': 'left|none|none|right',
      })
      .way(13, [2, 3], { name: 'Main St', lanes: '4' })
      .way(11, [6, 2, 4])
      .import();
    expect(result.arriving(1, 2)).toEqual(['left@60', 'through', 'through', 'right@60']);
  });

  it('leaves out a turn lane for a turn the map doesn’t have', () => {
    const result = widening({
      lanes: '3',
      'lanes:forward': '2',
      'lanes:backward': '1',
      'turn:lanes:forward': 'left|',
    });
    expect(result.arriving(1, 2)).toEqual(['any']);
    expect(result.kinds('note')).toContain('Turn lanes with no turn');
  });

  it('runs a turn lane the whole length of a block too short for a bay', () => {
    const result = new Drawing()
      .node(1, 200, 500)
      .node(5, 458, 500)
      .node(2, 500, 500)
      .node(3, 800, 500)
      .node(4, 500, 800)
      .node(6, 458, 200)
      .way(10, [1, 5], { name: 'Main St', lanes: '2' })
      .way(12, [5, 2], {
        name: 'Main St',
        lanes: '3',
        'lanes:forward': '2',
        'lanes:backward': '1',
        'turn:lanes:forward': 'none|right',
      })
      .way(13, [2, 3], { name: 'Main St', lanes: '2' })
      .way(11, [2, 4])
      .way(14, [5, 6])
      .import();
    expect(result.arriving(5, 2)).toEqual(['through', 'right']);
  });

  it('opens a left bay out of a centre turn lane', () => {
    const result = tee({ lanes: '3' }).import();
    expect(result.arriving(3, 2)).toEqual(['left@30', 'through']);
    // From the other side there is no left turn.
    expect(result.arriving(1, 2)).toEqual(['any']);
  });

  it('keeps a lane for every turn the junction has', () => {
    const result = tee({}, { lanes: '3', 'lanes:forward': '1', 'lanes:backward': '2' }).import();
    const graph = buildLaneGraph(result.map.network);
    const side = result.road(2, 4);
    const out = graph.lanes.filter((l) => l.roadId === side.id).flatMap((l) => l.successorIds);
    const turns = graph.lanes.filter((l) => out.includes(l.id) && l.nodeId === 'n2');
    expect(new Set(turns.map((l) => l.movement))).toEqual(new Set(['left', 'right']));
  });
});

describe('controls', () => {
  it('snaps a stop sign to the junction its traffic is driving to', () => {
    const drawing = (direction: string) =>
      new Drawing()
        .node(1, 200, 500)
        .node(2, 500, 500)
        .node(3, 800, 500)
        .node(4, 500, 800)
        .node(5, 500, 510, { highway: 'stop', direction })
        .way(10, [1, 2, 3])
        .way(11, [2, 5, 4])
        .import();
    const right = drawing('backward');
    expect(right.node(2).control).toBe('stop');
    expect(right.node(2).priorityRoadIds).toHaveLength(2);
    expect(right.node(2).priorityRoadIds).not.toContain(right.road(2, 4).id);
    // The other way it points at the dead end.
    const wrong = drawing('forward');
    expect(wrong.node(2).control).toBe('none');
    expect(wrong.kinds('check')).toContain('Control with no junction');
  });

  it('takes the nearer junction for a sign without a direction', () => {
    const result = new Drawing()
      .node(1, 200, 500)
      .node(2, 500, 500)
      .node(3, 800, 500)
      .node(4, 500, 800)
      .node(5, 500, 510, { highway: 'stop', stop: 'minor' })
      .way(10, [1, 2, 3])
      .way(11, [4, 5, 2])
      .import();
    expect(result.node(2).control).toBe('stop');
  });

  it('puts up a stop sign the data lacks, on the street it is for', () => {
    expect(tee().import().node(2).control).toBe('none');
    const signed = tee().import({ stopSigns: [{ node: 2, street: 'Side St' }] });
    expect(signed.node(2).control).toBe('stop');
    expect([...signed.node(2).priorityRoadIds!].sort()).toEqual(
      [signed.road(1, 2).id, signed.road(2, 3).id].sort(),
    );
    expect(signed.kinds('note')).toContain('Stop signs added by hand');
    expect(signed.kinds('check')).not.toContain('No sign or lights in the data');
    const wrong = [{ node: 4, street: 'Main St' }];
    expect(() => tee().import({ stopSigns: wrong })).toThrow(/Main St doesn’t meet node 4/);
  });

  it('makes an all-way stop of stop=all, and of signs on every way in', () => {
    const all = new Drawing()
      .node(1, 200, 500)
      .node(2, 500, 500, { highway: 'stop', stop: 'all' })
      .node(3, 800, 500)
      .node(4, 500, 800)
      .way(10, [1, 2, 3])
      .way(11, [2, 4])
      .import();
    expect(all.node(2).control).toBe('all_way_stop');
    const each = new Drawing()
      .node(1, 200, 500)
      .node(5, 490, 500, { highway: 'stop' })
      .node(2, 500, 500)
      .node(6, 510, 500, { highway: 'stop' })
      .node(3, 800, 500)
      .node(7, 500, 510, { highway: 'stop' })
      .node(4, 500, 800)
      .way(10, [1, 5, 2, 6, 3])
      .way(11, [2, 7, 4])
      .import();
    expect(each.node(2).control).toBe('all_way_stop');
  });

  it('never makes up a control the data doesn’t have', () => {
    const result = tee({ highway: 'secondary' }).import();
    expect(result.node(2).control).toBe('none');
    expect(result.kinds('check')).toContain('No sign or lights in the data');
  });

  it('guesses the far side of a crossing with one sign, and says so', () => {
    const result = new Drawing()
      .node(1, 200, 500)
      .node(2, 500, 500)
      .node(3, 800, 500)
      .node(4, 500, 800)
      .node(5, 500, 510, { highway: 'stop' })
      .node(6, 500, 200)
      .way(10, [1, 2, 3])
      .way(11, [6, 2, 5, 4])
      .import();
    expect(result.node(2).priorityRoadIds).toEqual([result.road(1, 2).id, result.road(2, 3).id]);
    expect(result.kinds('check')).toContain('Only some stop signs in the data');
  });

  it('joins the driveway to lights at a lot’s entrance', () => {
    const result = new Drawing()
      .node(1, 200, 500)
      .node(2, 500, 500, { highway: 'traffic_signals' })
      .node(3, 800, 500)
      .node(4, 500, 600)
      .way(10, [1, 2, 3])
      .way(11, [2, 4], { highway: 'service', service: 'parking_aisle' })
      .import();
    expect(result.node(2).control).toBe('signal');
    expect(result.roads).toHaveLength(3);
    const driveway = result.map.network.nodes.find((n) => n.id.startsWith('d'))!;
    expect(driveway.position[1]).toBeCloseTo(540, 0);
  });

  it('leaves out walk signals between junctions, and says so', () => {
    const result = new Drawing()
      .node(1, 200, 500)
      .node(5, 350, 500, { highway: 'traffic_signals', crossing: 'traffic_signals' })
      .node(2, 500, 500)
      .node(3, 800, 500)
      .node(4, 500, 800)
      .way(10, [1, 5, 2, 3])
      .way(11, [2, 4])
      .import();
    expect(result.node(2).control).toBe('none');
    expect(result.kinds('check')).toContain('Walk signals between junctions');
  });

  it('keeps turn rules, and flags those it can’t read', () => {
    const ruled = tee().rule(1, 'no_left_turn', 11, 2, 10).import();
    // Main St is one way through the junction: which half is meant isn't clear.
    expect(ruled.kinds('check')).toContain('Turn rules left out');

    const split = new Drawing()
      .node(1, 200, 500)
      .node(2, 500, 500)
      .node(3, 800, 500)
      .node(4, 500, 800)
      .way(10, [1, 2])
      .way(12, [2, 3])
      .way(11, [2, 4])
      .rule(1, 'no_left_turn', 11, 2, 10)
      .import();
    expect(split.arriving(4, 2)).toEqual(['right']);
    expect(split.road(2, 4).fromEnd).toEqual({ noLeftTurn: true });
  });
});
