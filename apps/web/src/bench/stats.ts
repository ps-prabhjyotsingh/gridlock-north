import type { StatsEvent } from '@gridlock/contracts';

export const WARMUP_MS = 2000;
export const MEASURE_MS = 30000;
export const BENCHMARK_DURATION_SECONDS = (WARMUP_MS + MEASURE_MS) / 1000;

export function frameStats(times: readonly number[]) {
  const elapsed = times.reduce((sum, value) => sum + value, 0);
  const slowest = [...times].sort((a, b) => b - a).slice(0, Math.ceil(times.length * 0.01));
  return {
    averageFps: elapsed ? (times.length * 1000) / elapsed : 0,
    lowFps: slowest.length ? (1000 * slowest.length) / slowest.reduce((a, b) => a + b, 0) : 0,
  };
}

export class Benchmark {
  private first: number | undefined;
  private previous: number | undefined;
  private start: number | undefined;
  private times: number[] = [];
  private samples: StatsEvent[] = [];
  done = false;

  firstFrame(now: number) {
    this.first ??= now;
  }
  stats(sample: StatsEvent) {
    if (this.start !== undefined && !this.done) this.samples.push(sample);
  }
  tick(now: number) {
    if (this.first === undefined || this.done) return undefined;
    if (now - this.first < WARMUP_MS)
      return { seconds: Math.ceil((WARMUP_MS + MEASURE_MS - (now - this.first)) / 1000) };
    this.start ??= now;
    if (this.previous !== undefined) this.times.push(now - this.previous);
    this.previous = now;
    if (now - this.start < MEASURE_MS)
      return { seconds: Math.ceil((MEASURE_MS - (now - this.start)) / 1000) };
    this.done = true;
    const weight = this.samples.reduce((sum, sample) => sum + sample.ticksPerSecond, 0);
    return {
      seconds: 0,
      result: {
        ...frameStats(this.times),
        stepAverage: weight
          ? this.samples.reduce(
              (sum, sample) => sum + sample.stepMsAvg * sample.ticksPerSecond,
              0,
            ) / weight
          : null,
        stepMax: this.samples.length
          ? Math.max(...this.samples.map((sample) => sample.stepMsMax))
          : null,
        ticksPerSecond: this.samples.length ? weight / this.samples.length : null,
      },
    };
  }
}
export type BenchmarkResult = NonNullable<NonNullable<ReturnType<Benchmark['tick']>>['result']> & {
  agentCount: number;
  pixelRatio: number;
  width: number;
  height: number;
  userAgent: string;
};
