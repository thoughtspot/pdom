import { vi } from 'vitest';

/**
 * Plays the part of the shell page inside a PDom iframe, so the library's
 * side of the protocol can be tested in jsdom, which can't load the real
 * cross-origin shell.
 *
 * - `send` posts a message to the parent window as if from the iframe, and
 *   resolves with the reply, or `NO_REPLY` if none comes within `waitMs`.
 * - `received` collects messages the library posts to the iframe.
 */
export const NO_REPLY = Symbol('no reply');

export interface ReceivedMessage {
    data: any;
    origin: string;
    port?: MessagePort;
}

export function fakeShell(getIframe: () => HTMLIFrameElement) {
    const received: ReceivedMessage[] = [];
    const openPorts: MessagePort[] = [];
    let spiedWindow: Window | null = null;

    /** Start recording messages posted to the iframe's current window. */
    function capture() {
        const win = getIframe().contentWindow;
        if (!win || win === spiedWindow) {
            return;
        }
        spiedWindow = win;
        vi.spyOn(win, 'postMessage').mockImplementation(((data: any, origin: string, transfer?: any[]) => {
            const port = transfer?.[0];
            if (port) {
                openPorts.push(port);
            }
            received.push({ data, origin, port });
        }) as any);
    }

    function send(data: any, { waitMs = 50, source }: { waitMs?: number, source?: any } = {}) {
        const channel = new MessageChannel();
        openPorts.push(channel.port1, channel.port2);
        const replies: any[] = [];
        const event = new Event('message');
        Object.defineProperties(event, {
            data: { value: data },
            source: { value: source === undefined ? getIframe().contentWindow : source },
            ports: { value: [channel.port2] },
        });
        const reply = new Promise<any>((resolve) => {
            channel.port1.onmessage = (e: MessageEvent) => {
                replies.push(e.data);
                resolve(e.data);
            };
            setTimeout(() => resolve(NO_REPLY), waitMs);
        });
        window.dispatchEvent(event);
        return Object.assign(reply, { replies });
    }

    /** Runs the shell's side of loading: pdom-init, then pdom-loaded. */
    async function load({ capabilities }: { capabilities?: string[] } = {}) {
        capture();
        const init = await send(
            capabilities ? { _type: 'pdom-init', capabilities } : { _type: 'pdom-init' });
        await send({ _type: 'pdom-loaded' });
        return init;
    }

    /** Replies to a message the library sent to the iframe. */
    function reply(message: ReceivedMessage, data: any) {
        message.port?.postMessage(data);
    }

    function close() {
        openPorts.forEach(p => p.close());
    }

    return { received, send, load, reply, capture, close };
}

export const flush = () => new Promise(resolve => setTimeout(resolve, 0));
