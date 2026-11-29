import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/club-browser',
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
  use: { baseURL: 'http://127.0.0.1:5183', serviceWorkers: 'block', trace: 'retain-on-failure', viewport: { width: 320, height: 812 } },
  webServer: { command: 'node scripts/clubTestServer.mjs', url: 'http://127.0.0.1:5183', reuseExistingServer: false, timeout: 60_000 },
});
