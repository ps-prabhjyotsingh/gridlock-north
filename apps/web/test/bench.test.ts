import { expect, it } from 'vitest';
import { BENCHMARK_DURATION_SECONDS, Benchmark, frameStats } from '../src/bench/stats';

it('derives the visible countdown from the warm-up and measurement durations', () => {
  expect(BENCHMARK_DURATION_SECONDS).toBe(32);
});

it('computes the mean of the slowest 1% of a known distribution', () => {
  const times = [...Array<number>(198).fill(10), 20, 40];
  const stats = frameStats(times);
  expect(stats.averageFps).toBeCloseTo(200000 / 2040);
  expect(stats.lowFps).toBeCloseTo(1000 / 30);
  expect(times[0]).toBe(10);
});
it('handles empty and short samples', () => {
  expect(frameStats([])).toEqual({ averageFps: 0, lowFps: 0 });
  expect(frameStats([10, 20]).lowFps).toBe(50);
});
it('waits for the first frame, discards warm-up, and measures 30 seconds once', () => {
  const bench = new Benchmark();
  expect(bench.tick(0)).toBeUndefined();
  bench.firstFrame(100);
  bench.firstFrame(200);
  expect(bench.tick(2099)?.result).toBeUndefined();
  bench.tick(2100);
  for (let now = 2110; now < 32100; now += 10) bench.tick(now);
  const result = bench.tick(32100)?.result;
  expect(result?.averageFps).toBe(100);
  expect(result?.lowFps).toBe(100);
  expect(result?.stepAverage).toBeNull();
  expect(bench.tick(32110)).toBeUndefined();
});
it('collects worker reports only during measurement and weights step means by tick rate', () => {
  const bench = new Benchmark();
  const sample = {
    type: 'stats' as const,
    tick: 10,
    agentCount: 1000,
    stepMsAvg: 2,
    stepMsMax: 4,
    ticksPerSecond: 10,
  };
  bench.stats(sample);
  bench.firstFrame(0);
  bench.tick(2000);
  bench.stats(sample);
  bench.stats({ ...sample, stepMsAvg: 5, stepMsMax: 9, ticksPerSecond: 5 });
  const result = bench.tick(32000)?.result;
  expect(result?.stepAverage).toBe(3);
  expect(result?.stepMax).toBe(9);
  expect(result?.ticksPerSecond).toBe(7.5);
});
