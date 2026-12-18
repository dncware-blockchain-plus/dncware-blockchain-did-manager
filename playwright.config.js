// playwright.config.js
const fs = require('fs');
const path = require('path');
const { defineConfig, devices } = require('@playwright/test');

const testPort = Number(process.env.TEST_PORT || 8011);
const runId = process.env.TEST_RUN_ID || `${new Date().toISOString().replace(/[.:]/g, '-')}-pid${process.pid}`;
const runOutputDir = path.join(__dirname, 'test-results', runId);
const serverLog = path.join(runOutputDir, 'test-server.log');

fs.mkdirSync(runOutputDir, { recursive: true });

module.exports = defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.js',
  outputDir: path.join(runOutputDir, 'artifacts'),
  preserveOutput: 'always',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 1,
  workers: 1,
  quiet: false,
  reporter: [
    ['list'],
    ['html', { outputFolder: path.join(runOutputDir, 'html'), open: 'never' }],
    ['json', { outputFile: path.join(runOutputDir, 'results.json') }],
    ['junit', {
      outputFile: path.join(runOutputDir, 'results.xml'),
      includeProjectInTestName: true,
      includeRetries: true,
    }],
    ['blob', { outputDir: path.join(runOutputDir, 'blob-report') }],
  ],
  
  use: {
    baseURL: `http://localhost:${testPort}`,
    trace: 'on',
    screenshot: 'on',
    video: 'on',
    timeout: 15000,
  },
  
  // テスト間の待機時間を追加
  globalSetup: undefined,
  globalTeardown: undefined,

  projects: [
    {
      name: 'chromium',
      use: { 
        ...devices['Desktop Chrome'],
      },
    }
  ],

  webServer: {
    command: `exec node tests/test-server.mjs > ${JSON.stringify(serverLog)} 2>&1`,
    port: testPort,
    reuseExistingServer: true,
    gracefulShutdown: {
      signal: 'SIGTERM',
      timeout: 500,
    },
  },
});