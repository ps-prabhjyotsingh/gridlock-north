import { AGENT_FRAME_STRIDE } from '@gridlock/contracts';
import { expect, it } from 'vitest';
import { DepartureCounter, frameHash } from '../src/test-hook';

const frame = (tick: number, ids: number[], x = 1) => {
  const values = new Float32Array(ids.length * AGENT_FRAME_STRIDE);
  ids.forEach((id, i) => {
    values[i * AGENT_FRAME_STRIDE] = id;
    values[i * AGENT_FRAME_STRIDE + 1] = x;
  });
  return { tick, agents: values.buffer };
};

it('hashes equal frames alike and tells a different tick or position apart', () => {
  expect(frameHash(frame(600, [1, 2]))).toBe(frameHash(frame(600, [1, 2])));
  expect(frameHash(frame(600, [1, 2]))).not.toBe(frameHash(frame(601, [1, 2])));
  expect(frameHash(frame(600, [1, 2]))).not.toBe(frameHash(frame(600, [1, 2], 1.5)));
  expect(frameHash(frame(600, [1, 2]))).toMatch(/^[0-9a-f]{8}$/);
});

it('counts cars that leave the map, and none on a reset', () => {
  const counter = new DepartureCounter();
  counter.frame(frame(1, [1, 2, 3]));
  counter.frame(frame(2, [2, 3, 4]));
  expect(counter.count).toBe(1);
  counter.frame(frame(3, [4]));
  expect(counter.count).toBe(3);
  counter.reset();
  counter.frame(frame(1, [7]));
  expect(counter.count).toBe(3);
});
