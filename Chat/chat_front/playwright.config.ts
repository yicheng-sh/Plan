import fs from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

const externalBaseUrl = process.env.E2E_BASE_URL;
const localFrontUrl = 'http://127.0.0.1:4173';
const hasSystemChrome =
  process.platform === 'darwin' && fs.existsSync('/Applications/Google Chrome.app');
const browserChannel = process.env.PLAYWRIGHT_CHANNEL || (hasSystemChrome ? 'chrome' : undefined);

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: {
    timeout: 15_000
  },
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: externalBaseUrl || localFrontUrl,
    trace: 'retain-on-failure',
    locale: 'zh-CN'
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        ...(browserChannel ? { channel: browserChannel } : {})
      }
    }
  ],
  webServer: externalBaseUrl
    ? undefined
    : [
        {
          command: 'cd ../chat_project && E2E_BACKEND_PORT=18090 go run ./cmd/e2e_server',
          url: 'http://127.0.0.1:18090/api/v1/health',
          reuseExistingServer: false,
          timeout: 60_000
        },
        {
          command:
            'VITE_PROXY_HTTP_TARGET=http://127.0.0.1:18090 npm run dev -- --host 127.0.0.1 --port 4173 --strictPort',
          url: localFrontUrl,
          reuseExistingServer: false,
          timeout: 60_000
        }
      ]
});
