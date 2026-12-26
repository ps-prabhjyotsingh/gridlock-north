import { defineConfig } from 'vitest/config';

// The golden replay and long-run tests step 1,000 cars for thousands of ticks. In CI they run
// while other jobs share the runner's CPU, so allow far longer than Vitest's 5 s default.
export default defineConfig({ test: { testTimeout: 60_000 } });
