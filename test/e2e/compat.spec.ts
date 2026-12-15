import { expect, Page, test } from '@playwright/test';

// pdom.dev serves one shell to every published library version, and
// self-hosted shells may lag behind the library. These tests pair the
// current code with the 0.11.0 release (test/e2e/fixtures/legacy-0.11.0)
// in both directions.

const ECHO = '/test/e2e/fixtures/child-echo.ts';

declare global {
    interface Window { harness: any }
}

async function open(page: Page, query: string) {
    await page.goto(`/test/e2e/fixtures/index.html?${query}`);
    await page.waitForFunction(() => !!window.harness);
}

async function createAndRender(page: Page, id: string, script = ECHO) {
    await page.evaluate(([id, script]) => window.harness.create(id, script), [id, script] as const);
    return page.evaluate((id) => window.harness.render(id), id);
}

for (const [name, query] of [
    ['0.11.0 library with the current shell', 'lib=legacy'],
    ['current library with the 0.11.0 shell', 'shell=legacy'],
] as const) {
    test.describe(name, () => {
        test('loads and exchanges messages both ways', async ({ page }) => {
            await open(page, query);
            expect(await createAndRender(page, 'a')).toBe('loaded');
            expect(await page.evaluate(() => window.harness.send('a', { type: 'echo', payload: 7 }))).toEqual({ echoed: 7 });
            await page.evaluate(() => window.harness.listen('a'));
            expect(await page.evaluate(() => window.harness.send('a', { type: 'call-parent', payload: 'hi' }))).toEqual({ ack: 'hi' });
        });

        test('rejects render() when the script fails to load', async ({ page }) => {
            await open(page, query);
            expect(await createAndRender(page, 'a', '/test/e2e/fixtures/child-fail.ts'))
                .toEqual({ rejected: expect.stringContaining('load failure') });
        });

        test('an unhandled rejection after load changes nothing', async ({ page }) => {
            await open(page, query);
            await createAndRender(page, 'a');
            await page.evaluate(() => window.harness.send('a', { type: 'reject-later' }));
            await page.waitForTimeout(200);
            expect(await page.evaluate(() => window.harness.send('a', { type: 'echo', payload: 1 }))).toEqual({ echoed: 1 });
        });
    });
}

test.describe('0.11.0 React wrapper with the current shell', () => {
    test('renders props and calls callbacks', async ({ page }) => {
        await page.goto('/test/e2e/fixtures/react.html?lib=legacy');
        const frame = page.frameLocator('iframe').first();
        await expect(frame.locator('#label')).toHaveText('count is 0');
        await frame.locator('#pick').click();
        await expect(page.locator('#count')).toHaveText('1');
        await expect(frame.locator('#label')).toHaveText('count is 1');
        await expect(frame.locator('#result')).toHaveText('returned 1');
    });

    test('a throwing callback is not turned into a value', async ({ page }) => {
        // 0.11.0 never sends error replies, so the call stays pending as before.
        await page.goto('/test/e2e/fixtures/react.html?lib=legacy');
        const frame = page.frameLocator('iframe').first();
        await expect(frame.locator('#label')).toHaveText('count is 0');
        await frame.locator('#fail').click();
        await page.waitForTimeout(500);
        await expect(frame.locator('#result')).toHaveText('');
    });
});
