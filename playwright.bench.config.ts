// The benchmarks (npm run bench): real Chrome, one test at a time, against the built site. Not part of `npm test` or
// the browser tests; they time things, and times depend on the machine. Results: test-results/bench/results.json.
import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: 'tests/bench',
  testMatch: '**/*.bench.ts',
  globalSetup: './tests/bench/setup.ts',
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 15 * 60_000,
  reporter: [['list']],
  use: { baseURL: 'http://127.0.0.1:4174', acceptDownloads: true, ...devices['Desktop Chrome'], viewport: { width: 1280, height: 860 }, ...(process.env.CHROMIUM_PATH ? { launchOptions: { executablePath: process.env.CHROMIUM_PATH } } : {}) },
  webServer: { command: 'node tests/e2e/server.mjs', url: 'http://127.0.0.1:4174', reuseExistingServer: false, env: { PORT: '4174' } },
})
