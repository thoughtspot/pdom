import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PDom, { generateIframeSrc } from '../../library/index';
import { getScriptUrlFromFunction } from '../../library/util';
import { NO_REPLY, flush, fakeShell } from './fake-shell';

const SHELL_ORIGIN = 'https://shell.example';

let container: HTMLElement;
let shells: ReturnType<typeof fakeShell>[] = [];

function create(options: Partial<ConstructorParameters<typeof PDom>[1] & object> = {}) {
    const pdom = new PDom(container, {
        scripts: ['https://app.example/script.js'],
        domainUrl: SHELL_ORIGIN,
        ...options,
    });
    const shell = fakeShell(() => pdom.containerEl as HTMLIFrameElement);
    shells.push(shell);
    return { pdom, shell };
}

beforeEach(() => {
    container = document.createElement('div');
    container.id = 'root';
    document.body.appendChild(container);
});

afterEach(() => {
    shells.forEach(s => s.close());
    shells = [];
    document.body.innerHTML = '';
});

describe('getScriptUrlFromFunction', () => {
    it('returns strings unchanged', () => {
        expect(getScriptUrlFromFunction('https://a.example/x.js')).toBe('https://a.example/x.js');
    });

    it('reads the URL from a dynamic import', () => {
        // Built with new Function so Vitest doesn't rewrite the import().
        const url = getScriptUrlFromFunction(new Function('return import("https://a.example/x.js")') as any);
        expect(url).toBe('https://a.example/x.js');
    });

    it('reads the URL when a bundler wraps the import', () => {
        const fn = new Function(
            'return __vitePreload(() => import(\n  "https://a.example/chunk-1.js"\n), [])') as any;
        expect(getScriptUrlFromFunction(fn)).toBe('https://a.example/chunk-1.js');
    });

    it('explains what to do when there is no dynamic import', () => {
        const fn = () => (globalThis as any).__webpack_require__.e(1);
        expect(() => getScriptUrlFromFunction(fn)).toThrow(/pass the script URL as a string/);
    });
});

describe('generateIframeSrc', () => {
    it('uses a random pdom.dev subdomain by default', () => {
        const a = new URL(generateIframeSrc());
        const b = new URL(generateIframeSrc());
        expect(a.hostname).toMatch(/^[0-9a-f]{8}\.pdom\.dev$/);
        expect(a.hostname).not.toBe(b.hostname);
        expect(a.searchParams.get('host')).toBe(window.location.host);
        expect(a.searchParams.get('scheme')).toBe(window.location.protocol.replace(':', ''));
    });

    it('uses the given origin and flags', () => {
        const url = new URL(generateIframeSrc('https://self.example', true));
        expect(url.origin).toBe('https://self.example');
        expect(url.searchParams.get('disable-origin-agent-cluster')).toBe('true');
    });

    it('works without crypto.randomUUID (insecure contexts)', () => {
        // Shadow the prototype method with an own property, then remove it.
        Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true });
        try {
            expect(new URL(generateIframeSrc()).hostname).toMatch(/^[0-9a-f]{8}\.pdom\.dev$/);
        } finally {
            delete (crypto as any).randomUUID;
        }
    });
});

describe('constructor', () => {
    it('requires an element', () => {
        expect(() => new PDom(null as any, { scripts: [] })).toThrow('Element is required');
        expect(() => new PDom('#missing', { scripts: [] })).toThrow('Element not found');
    });

    it('accepts a selector and a bare import function', () => {
        const pdom = new PDom('#root', new Function('return import("https://a.example/x.js")') as any);
        expect(pdom.scriptUrls).toEqual(['https://a.example/x.js']);
    });
});

describe('render', () => {
    it('puts the iframe in the container and answers pdom-init', async () => {
        container.innerHTML = '<span>child</span>';
        const { pdom, shell } = create();
        const loaded = pdom.render();
        expect(container.firstElementChild).toBe(pdom.containerEl);
        expect(pdom.iframeSrc.startsWith(SHELL_ORIGIN)).toBe(true);

        const init = await shell.load();
        expect(init).toMatchObject({
            nodeOuterHTML: expect.stringContaining('id="root"'),
            scriptUrls: ['https://app.example/script.js'],
        });
        expect(init.nodeOuterHTML).toContain('<span>child</span>');
        await expect(loaded).resolves.toBeUndefined();
    });

    it('rejects with the pdom-error message', async () => {
        const { pdom, shell } = create();
        const loaded = pdom.render();
        const message = { _type: 'pdom-error', error: { message: 'boom', type: 'error' } };
        const rejected = expect(loaded).rejects.toEqual(message);
        await shell.send(message);
        await rejected;
    });

    it('ignores messages from other windows', async () => {
        const { pdom, shell } = create();
        pdom.render();
        const reply = await shell.send({ _type: 'pdom-init' }, { source: window });
        expect(reply).toBe(NO_REPLY);
    });

    it('does not throw on null messages', async () => {
        const errors: any[] = [];
        const onError = (e: any) => errors.push(e);
        window.addEventListener('unhandledrejection', onError);
        const { pdom, shell } = create();
        pdom.render();
        await shell.send(null);
        window.removeEventListener('unhandledrejection', onError);
        expect(errors).toEqual([]);
    });

    it('reloads on a second call without adding a second listener', async () => {
        const { pdom, shell } = create();
        const first = pdom.render();
        const second = pdom.render();
        expect(container.children).toHaveLength(1);

        const init = shell.send({ _type: 'pdom-init' });
        await init;
        await flush();
        expect(init.replies).toHaveLength(1);

        await shell.send({ _type: 'pdom-loaded' });
        await expect(first).resolves.toBeUndefined();
        await expect(second).resolves.toBeUndefined();
    });

    it('rejects after loadTimeoutMs if set', async () => {
        vi.useFakeTimers();
        try {
            const { pdom } = create({ loadTimeoutMs: 1000 });
            const loaded = pdom.render();
            vi.advanceTimersByTime(1000);
            await expect(loaded).rejects.toThrow(/did not load within 1000ms/);
        } finally {
            vi.useRealTimers();
        }
    });

    it('has no timeout by default', async () => {
        vi.useFakeTimers();
        try {
            const { pdom, shell } = create();
            const loaded = pdom.render();
            vi.advanceTimersByTime(10 * 60 * 1000);
            vi.useRealTimers();
            await shell.load();
            await expect(loaded).resolves.toBeUndefined();
        } finally {
            vi.useRealTimers();
        }
    });
});

describe('sendMessage', () => {
    it('rejects with a clear message before render()', async () => {
        const { pdom } = create();
        await expect(pdom.sendMessage({})).rejects.toThrow('call render() before sendMessage()');
    });

    it('waits for the load, then posts to the iframe origin', async () => {
        const { pdom, shell } = create();
        pdom.render();
        shell.capture();
        const response = pdom.sendMessage({ hello: 1 });
        await flush();
        expect(shell.received).toHaveLength(0);

        await shell.load();
        await flush();
        expect(shell.received).toHaveLength(1);
        expect(shell.received[0].data).toEqual({ hello: 1 });
        expect(shell.received[0].origin).toBe(pdom.iframeSrc);

        shell.reply(shell.received[0], 'pong');
        await expect(response).resolves.toBe('pong');
    });

    it('keeps the order of messages sent before the load', async () => {
        const { pdom, shell } = create();
        pdom.render();
        shell.capture();
        for (let i = 0; i < 20; i++) {
            pdom.sendMessage({ i });
        }
        await shell.load();
        await flush();
        expect(shell.received.map(m => m.data.i)).toEqual([...Array(20).keys()]);
    });
});

describe('onMessage and onError', () => {
    it('only receives messages from its own iframe, including after a reload', async () => {
        const { pdom, shell } = create();
        pdom.render();
        await shell.load();
        const seen: any[] = [];
        pdom.onMessage((data) => {
            seen.push(data);
            return 'ack';
        });

        await shell.send({ n: 1 }, { source: window });
        expect(await shell.send({ n: 2 })).toBe('ack');
        pdom.render();
        expect(await shell.send({ n: 3 })).toBe('ack');
        expect(seen).toEqual([{ n: 2 }, { n: 3 }]);
    });

    it('unsubscribes', async () => {
        const { pdom, shell } = create();
        pdom.render();
        const cb = vi.fn();
        const unsubscribe = pdom.onMessage(cb);
        unsubscribe();
        await shell.send({ n: 1 });
        expect(cb).not.toHaveBeenCalled();
    });

    it('reports errors after load without rejecting render()', async () => {
        const { pdom, shell } = create();
        const loaded = pdom.render();
        const errors: any[] = [];
        pdom.onError(e => errors.push(e));
        await shell.load();

        await shell.send({ _type: 'pdom-runtime-error', error: { message: 'rejected', type: 'unhandledrejection' } });
        await shell.send({ _type: 'pdom-error', error: { message: 'late', type: 'error' } });

        await expect(loaded).resolves.toBeUndefined();
        expect(errors).toEqual([
            { message: 'rejected', type: 'unhandledrejection' },
            { message: 'late', type: 'error' },
        ]);
    });

    it('does not reject render() for an unhandled rejection during load', async () => {
        const { pdom, shell } = create();
        const loaded = pdom.render();
        await shell.send({ _type: 'pdom-runtime-error', error: { message: 'rejected' } });
        await shell.load();
        await expect(loaded).resolves.toBeUndefined();
    });
});

describe('destroy', () => {
    it('removes the iframe and rejects a pending render()', async () => {
        const { pdom } = create();
        const loaded = pdom.render();
        pdom.destroy();
        expect(container.children).toHaveLength(0);
        expect(pdom.isDestroyed).toBe(true);
        await expect(loaded).rejects.toThrow('destroyed');
    });

    it('rejects a sendMessage that is waiting for a reply', async () => {
        const { pdom, shell } = create();
        pdom.render();
        await shell.load();
        const response = pdom.sendMessage({});
        await flush();
        pdom.destroy();
        await expect(response).rejects.toThrow('destroyed');
    });

    it('removes onMessage and onError subscriptions', async () => {
        const { pdom, shell } = create();
        pdom.render();
        await shell.load();
        const onMessage = vi.fn();
        const onError = vi.fn();
        pdom.onMessage(onMessage);
        pdom.onError(onError);
        const iframeWindow = (pdom.containerEl as HTMLIFrameElement).contentWindow;
        pdom.destroy();

        expect(await shell.send({ n: 1 }, { source: iframeWindow })).toBe(NO_REPLY);
        expect(onMessage).not.toHaveBeenCalled();
        expect(onError).not.toHaveBeenCalled();
    });

    it('makes later calls reject, and can be called twice', async () => {
        const { pdom } = create();
        pdom.destroy();
        pdom.destroy();
        await expect(pdom.render()).rejects.toThrow('destroyed');
        await expect(pdom.sendMessage({})).rejects.toThrow('destroyed');
    });
});

describe('noIframe', () => {
    const fixture = (name: string) => new URL(`./fixtures/${name}`, import.meta.url).href;

    it('loads every script, in order', async () => {
        (globalThis as any).__loadOrder = [];
        const pdom = new PDom(container, {
            scripts: [fixture('first.js'), fixture('second.js')],
            noIframe: true,
        });
        await pdom.render();
        expect((globalThis as any).__loadOrder).toEqual(['first', 'second']);
        expect(pdom.containerEl).toBe(container);
    });

    it('rejects sendMessage with a clear message', async () => {
        const pdom = new PDom(container, { scripts: [], noIframe: true });
        await expect(pdom.sendMessage({})).rejects.toThrow('not available in noIframe mode');
    });

    it('throws from onMessage, as before, with a clear message', () => {
        const pdom = new PDom(container, { scripts: [], noIframe: true });
        expect(() => pdom.onMessage(() => undefined)).toThrow('not available in noIframe mode');
    });
});
