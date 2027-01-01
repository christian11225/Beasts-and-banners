import { defineConfig, devices } from '@playwright/test';

const projects = [
  {
    name: 'chromium',
    use: {
      ...devices['Desktop Chrome'],
      launchOptions: {
        executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined,
      },
    },
  },
];

if (process.env.PLAYWRIGHT_FIREFOX === '1' || process.env.FIREFOX_EXECUTABLE_PATH) {
  projects.push({
    name: 'firefox',
    use: {
      ...devices['Desktop Firefox'],
      launchOptions: {
        executablePath: process.env.FIREFOX_EXECUTABLE_PATH || undefined,
      },
    },
  });
}

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:5173',
    trace: 'retain-on-failure',
    viewport: { width: 1280, height: 720 },
  },
  projects,
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1',
    url: 'http://127.0.0.1:5173',
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
