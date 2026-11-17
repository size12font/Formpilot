import { defineConfig } from '@playwright/test';
import { resolve } from 'node:path';

const evidence = process.env.VERIFY_EVIDENCE;
if (!evidence) throw new Error('Run python3 verification/verify.py.');

export default defineConfig({
  testDir: '../tests/browser',
  testMatch: 'extensionFlows.spec.ts',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  workers: 1,
  retries: 0,
  outputDir: resolve(evidence, 'browser-artifacts'),
  reporter: [['list']],
  use: { trace: 'on', screenshot: 'on', video: 'retain-on-failure' },
  webServer: [
    { command: 'node scripts/serve-fixtures.mjs --host=127.0.0.1 --port=8765', url: 'http://127.0.0.1:8765/', reuseExistingServer: false, timeout: 30_000, cwd: resolve(import.meta.dirname, '..') },
    { command: 'node scripts/serve-fixtures.mjs --host=localhost --port=8766', url: 'http://localhost:8766/', reuseExistingServer: false, timeout: 30_000, cwd: resolve(import.meta.dirname, '..') },
  ],
});
