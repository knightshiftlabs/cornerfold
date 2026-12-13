import { defineConfig, devices } from '@playwright/test'

// The one-file build (npm run build:single) opened straight from disk, as a person would: no server, and every request
// to anything but the file itself refused. Build first: `npm run test:single` does both.
const chromium = process.env.CHROMIUM_PATH
  ? { executablePath: process.env.CHROMIUM_PATH, args: process.env.CHROMIUM_ARGS ? JSON.parse(process.env.CHROMIUM_ARGS) : undefined }
  : {}

export default defineConfig({
  testDir: 'tests/single',
  testMatch: '**/*.spec.ts',
  globalSetup: './tests/e2e/global-setup.ts',
  retries: 0,
  workers: 2,
  timeout: 150_000,
  expect: { timeout: 20_000 },
  reporter: process.env.CI ? [['github'], ['list']] : [['list']],
  use: { acceptDownloads: true, trace: 'retain-on-failure', screenshot: 'only-on-failure', launchOptions: chromium },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 860 } } }],
})
