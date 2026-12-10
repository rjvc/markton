'use strict';
// Testes ponta a ponta: cada ficheiro arranca o seu servidor (ver test/e2e/fixtures.js)
const { defineConfig, devices } = require('@playwright/test');

module.exports = defineConfig({
  testDir: 'test/e2e',
  timeout: 60000,
  expect: { timeout: 10000 },
  fullyParallel: false,
  workers: process.env.CI ? 2 : 3,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    trace: 'off',
    viewport: { width: 1440, height: 900 },
    locale: 'pt-PT',
    // os pedidos diretos à API (page.request) não levam o Accept-Language do locale: os erros viriam em inglês
    extraHTTPHeaders: { 'Accept-Language': 'pt-PT' }
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }
  ]
});
