const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  testDir: __dirname,
  timeout: 30_000,
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: { baseURL: 'http://127.0.0.1:8090', trace: 'retain-on-failure' },
  // Static server for the site plus a local PeerJS server, so tests never touch the internet.
  webServer: { command: 'node server.js', cwd: __dirname, url: 'http://127.0.0.1:8090', reuseExistingServer: false },
});
