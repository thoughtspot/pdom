import { expect, test } from '@playwright/test';

// The shell loads React from esm.sh, so these tests need network access.

test('renders props and calls the latest callback', async ({ page }) => {
    await page.goto('/test/e2e/fixtures/react.html');
    const frame = page.frameLocator('iframe').first();

    await expect(frame.locator('#label')).toHaveText('count is 0');
    await frame.locator('#pick').click();
    await expect(page.locator('#count')).toHaveText('1');
    await expect(frame.locator('#label')).toHaveText('count is 1');
    await expect(frame.locator('#result')).toHaveText('returned 1');

    // With the first render's callback this would return 1 again.
    await frame.locator('#pick').click();
    await expect(page.locator('#count')).toHaveText('2');
    await expect(frame.locator('#result')).toHaveText('returned 2');
});

test('rejects in the iframe when a parent callback throws', async ({ page }) => {
    await page.goto('/test/e2e/fixtures/react.html');
    const frame = page.frameLocator('iframe').first();
    await frame.locator('#fail').click();
    await expect(frame.locator('#result')).toHaveText('RangeError: parent says no');
});

test('keeps one iframe per component under StrictMode', async ({ page }) => {
    await page.goto('/test/e2e/fixtures/react.html');
    await expect(page.frameLocator('iframe').first().locator('#label')).toBeVisible();
    await expect(page.locator('iframe')).toHaveCount(1);
});

test('known limitation: components that use hooks fail', async ({ page }) => {
    test.fail(true,
        'The component is bundled with the app\'s copy of React, but the shell renders it with ' +
        'a separate copy from esm.sh, so hooks throw "Invalid hook call". This test starts ' +
        'passing (and is reported) once that is fixed.');
    await page.goto('/test/e2e/fixtures/react.html?hooks');
    await expect(page.frameLocator('iframe').nth(1).locator('#hooks')).toHaveText('5', { timeout: 5000 });
});
