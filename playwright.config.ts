import { defineConfig, devices } from '@playwright/test';

// Two dev servers on different origins, so the iframe is really cross-origin:
// the page using the library on localhost:5183, and the shell from hosting/
// (what pdom.dev serves) on 127.0.0.1:5184.
export const HOST_URL = 'http://localhost:5183';
export const SHELL_URL = 'http://127.0.0.1:5184';

export default defineConfig({
    testDir: 'test/e2e',
    timeout: 30_000,
    retries: process.env.CI ? 1 : 0,
    reporter: process.env.CI ? 'github' : 'list',
    use: {
        baseURL: HOST_URL,
        trace: 'retain-on-failure',
    },
    projects: [
        { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    ],
    webServer: [
        {
            command: 'npx vite --config test/e2e/vite.shell.config.ts',
            url: `${SHELL_URL}/`,
            reuseExistingServer: !process.env.CI,
        },
        {
            command: 'npx vite --config test/e2e/vite.legacy-shell.config.ts',
            url: 'http://127.0.0.1:5185/',
            reuseExistingServer: !process.env.CI,
        },
        {
            command: 'npx vite --config test/e2e/vite.host.config.ts',
            url: `${HOST_URL}/test/e2e/fixtures/index.html`,
            reuseExistingServer: !process.env.CI,
        },
    ],
});
