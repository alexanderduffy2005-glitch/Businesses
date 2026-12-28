import { defineConfig } from '@playwright/test';
import fs from 'node:fs';

const PORT = 3100;
const preinstalled = '/opt/pw-browsers/chromium';

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  workers: 1,
  use: {
    baseURL: `http://localhost:${PORT}`,
    launchOptions: fs.existsSync(preinstalled) ? { executablePath: preinstalled } : {},
  },
  webServer: {
    command: `rm -rf .data/e2e && mkdir -p .data && npx tsx scripts/seed.ts && npx next dev -p ${PORT}`,
    url: `http://localhost:${PORT}/login`,
    timeout: 180_000,
    reuseExistingServer: false,
    env: { DATABASE_URL: 'pglite:.data/e2e', AUTH_SECRET: 'e2e-secret-not-for-production', SEED_OUT: 'e2e/.seed.json',
      VAPI_WEBHOOK_SECRET: 'test-secret', NOTIFY_SECRET: 'test-notify', MESSAGING_MODE: 'test', PAYMENTS_MODE: 'test', PAYMENTS_WEBHOOK_SECRET: 'test-payments', RECORDINGS_DIR: '.data/e2e-recordings', PUBLIC_BASE_URL: `http://localhost:${PORT}`, ANTHROPIC_API_KEY: '' },
  },
});
