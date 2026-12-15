import { expect, Page, test } from '@playwright/test';

const SHELL_ORIGIN = 'http://127.0.0.1:5184';
const ECHO = '/test/e2e/fixtures/child-echo.ts';

declare global {
    interface Window { harness: any }
}

async function open(page: Page) {
    await page.goto('/test/e2e/fixtures/index.html');
    await page.waitForFunction(() => !!window.harness);
}

async function createAndRender(page: Page, id: string, script = ECHO, options = {}) {
    await page.evaluate(([id, script, options]) => window.harness.create(id, script, options), [id, script, options] as const);
    return page.evaluate((id) => window.harness.render(id), id);
}

test.beforeEach(async ({ page }) => {
    await open(page);
});

test('loads the script in a cross-origin iframe with its own agent cluster', async ({ page }) => {
    expect(await createAndRender(page, 'a')).toBe('loaded');
    const info = await page.evaluate(() => window.harness.send('a', { type: 'inspect' }));
    expect(info).toEqual({ origin: SHELL_ORIGIN, originAgentCluster: true, root: 'a' });
});

test('keeps the order of many messages and replies to each', async ({ page }) => {
    await createAndRender(page, 'a');
    const replies = await page.evaluate(() => Promise.all(
        Array.from({ length: 100 }, (_, i) => window.harness.send('a', { type: 'echo', payload: i }))));
    expect(replies.map((r: any) => r.echoed)).toEqual([...Array(100).keys()]);
    const log = await page.evaluate(() => window.harness.send('a', { type: 'log' }));
    expect(log).toEqual([...Array(100).keys()]);
});

test('queues messages sent before the iframe has loaded', async ({ page }) => {
    const replies = await page.evaluate(async () => {
        window.harness.create('a', '/test/e2e/fixtures/child-echo.ts');
        const loaded = window.harness.render('a');
        const sends = [1, 2, 3].map(i => window.harness.send('a', { type: 'echo', payload: i }));
        await loaded;
        return Promise.all(sends);
    });
    expect(replies.map((r: any) => r.echoed)).toEqual([1, 2, 3]);
});

test('keeps two instances apart', async ({ page }) => {
    await createAndRender(page, 'a');
    await createAndRender(page, 'b');
    const srcs = await page.$$eval('iframe', els => els.map(e => new URL((e as HTMLIFrameElement).src).origin));
    expect(new Set(srcs).size).toBe(1); // same shell origin in this setup...
    await page.evaluate(() => {
        window.harness.listen('a');
        window.harness.listen('b');
    });
    const reply = await page.evaluate(() => window.harness.send('b', { type: 'call-parent', payload: 'from b' }));
    expect(reply).toEqual({ ack: 'from b' });
    const [a, b] = await page.evaluate(() => [window.harness.events('a'), window.harness.events('b')]);
    expect(a).toEqual([]);
    expect(b).toEqual([{ kind: 'message', message: { payload: 'from b' } }]);
});

test('rejects render() when the script fails to load', async ({ page }) => {
    const result = await createAndRender(page, 'a', '/test/e2e/fixtures/child-fail.ts');
    expect(result).toEqual({ rejected: expect.stringContaining('load failure') });
});

test('reports errors after load to onError without breaking messaging', async ({ page }) => {
    await createAndRender(page, 'a');
    await page.evaluate(() => window.harness.send('a', { type: 'throw-later' }));
    await page.evaluate(() => window.harness.send('a', { type: 'reject-later' }));
    await expect.poll(() => page.evaluate(() => window.harness.events('a'))).toEqual([
        { kind: 'error', message: expect.stringContaining('late boom'), type: 'error' },
        { kind: 'error', message: 'late rejection', type: 'unhandledrejection' },
    ]);
    expect(await page.evaluate(() => window.harness.send('a', { type: 'echo', payload: 1 }))).toEqual({ echoed: 1 });
});

test('render() again reloads the iframe and messaging still works', async ({ page }) => {
    await createAndRender(page, 'a');
    await page.evaluate(() => window.harness.listen('a'));
    expect(await page.evaluate(() => window.harness.render('a'))).toBe('loaded');
    expect(await page.locator('iframe').count()).toBe(1);
    const log = await page.evaluate(() => window.harness.send('a', { type: 'log' }));
    expect(log).toEqual([]); // a fresh document
    const reply = await page.evaluate(() => window.harness.send('a', { type: 'call-parent', payload: 1 }));
    expect(reply).toEqual({ ack: 1 });
    // onMessage listeners also see the shell's own messages (the handshake
    // after the reload), as they always have.
    const events = await page.evaluate(() => window.harness.events('a'));
    expect(events.filter((e: any) => !e.message._type)).toEqual([{ kind: 'message', message: { payload: 1 } }]);
});

test('destroy() removes the iframe and rejects a send waiting for a reply', async ({ page }) => {
    await createAndRender(page, 'a');
    const result = await page.evaluate(async () => {
        const pending = window.harness.sendSettled('a', { type: 'never' });
        await new Promise(r => setTimeout(r, 50));
        window.harness.destroy('a');
        return pending;
    });
    expect(result).toEqual({ rejected: expect.stringContaining('destroyed') });
    expect(await page.locator('iframe').count()).toBe(0);
});

test('loadTimeoutMs rejects render() when the shell never answers', async ({ page }) => {
    const result = await createAndRender(page, 'a', ECHO, {
        domainUrl: 'http://localhost:5183/test/e2e/fixtures/blank.html',
        loadTimeoutMs: 500,
    });
    expect(result).toEqual({ rejected: expect.stringContaining('did not load within 500ms') });
});
