import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './smoke',
  forbidOnly: !!process.env.CI,
  workers: 1,
  // CI's shell runner renders with SwiftShader beside other jobs: smoke tests
  // there run 15–25 times slower than on a laptop (25–50 s each on 2026-11-06),
  // so heavier tests overran 60 s.
  timeout: process.env.CI ? 150_000 : 30_000,
  // On that runner a test that waits on the clock now and then misses by a
  // frame (pipelines 1644, 1664 and 1670 each failed a different two or three,
  // all passing locally): CI tries a failed test once more and reports it as
  // flaky, so the list still shows it. Local runs never retry.
  retries: process.env.CI ? 1 : 0,
  expect: {
    timeout: process.env.CI ? 30_000 : undefined,
  },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://127.0.0.1:4173',
    browserName: 'chromium',
    launchOptions: {
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 } } },
    {
      name: 'phone',
      use: {
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        deviceScaleFactor: 3,
      },
    },
  ],
  webServer: {
    command: 'pnpm preview --host 127.0.0.1 --port 4173 --strictPort',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false,
  },
});
