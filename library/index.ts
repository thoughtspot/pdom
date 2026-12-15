import { ON_MESSAGE_CALLBACK_SKIP_PROCESSING, sendMessage } from 'promise-postmessage';
import { getScriptUrlFromFunction } from './util';

export interface PDomOptions {
    scripts: Array<(() => Promise<any>) | string>;
    domainUrl?: string;
    noIframe?: boolean;
    disableOriginAgentCluster?: boolean;
    /**
     * If set, `render()` rejects when the iframe has not reported that it
     * loaded within this many milliseconds. Off by default.
     */
    loadTimeoutMs?: number;
}

/**
 * An error reported by the iframe, as passed to `onError` listeners.
 */
export interface PDomError {
    message: string;
    type?: string;
    [key: string]: any;
}

const DOMAIN_SUFFIX = 'pdom.dev';

/**
 * Optional features a shell (the page served inside the iframe) can advertise
 * in its `pdom-init` message. Older shells advertise none, and the library
 * then keeps the original protocol.
 */
export const SHELL_CAPABILITIES = {
    CALLBACK_ERRORS: 'callback-errors',
} as const;

function randomId() {
    // crypto.randomUUID only exists in secure contexts (https or localhost).
    if (typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID().slice(0, 8);
    }
    const bytes = crypto.getRandomValues(new Uint8Array(4));
    return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

export function generateIframeSrc(origin?: string, disableOriginAgentCluster?: boolean) {
    origin = origin || `https://${randomId()}.${DOMAIN_SUFFIX}`;
    const url = new URL(origin);
    const params = url.searchParams;
    params.set('host', window.location.host);
    params.set('scheme', window.location.protocol.replace(':', ''));
    if (disableOriginAgentCluster) {
        params.set('disable-origin-agent-cluster', 'true');
    }
    return url.href;
}

interface Deferred {
    promise: Promise<void>;
    resolve: () => void;
    reject: (err: any) => void;
    readonly settled: boolean;
}

function createDeferred(): Deferred {
    let settled = false;
    let resolve: () => void;
    let reject: (err: any) => void;
    const promise = new Promise<void>((res, rej) => {
        resolve = () => { settled = true; res(); };
        reject = (err) => { settled = true; rej(err); };
    });
    return {
        promise,
        resolve,
        reject,
        get settled() { return settled; },
    };
}

/**
 * Settles with the first promise that fulfils; rejects with the first error
 * only if every promise rejects.
 */
function firstFulfilled<T>(promises: Promise<T>[]): Promise<T> {
    return new Promise((resolve, reject) => {
        let rejections = 0;
        let firstError: any;
        promises.forEach(p => p.then(resolve, (err) => {
            if (rejections === 0) {
                firstError = err;
            }
            rejections += 1;
            if (rejections === promises.length) {
                reject(firstError);
            }
        }));
    });
}

type MessageCallback = (data: any) => any;
/**
 * Called when a message callback throws, or its result cannot be posted back.
 * Its return value is sent as the reply instead; if it throws, no reply is sent.
 */
type ReplyErrorHandler = (err: any) => any;

export default class PDom {
    #iframeEl: HTMLIFrameElement;
    #unsubscribeFromIframeMessages: (() => void) | undefined;
    #subscriptions = new Set<() => void>();
    #errorListeners = new Set<(err: PDomError) => void>();
    #pendingRejects = new Set<(err: any) => void>();
    #load: Deferred | undefined;
    #loadTimer: ReturnType<typeof setTimeout> | undefined;
    #destroyed = false;
    #shellCapabilities: string[] = [];
    private callbacks: Record<string, Function[]> = {};
    private options: PDomOptions & { scriptUrls?: string[] };
    private el: HTMLElement;
    #iframeSrc: string;
    protected framework: string;
    protected frameworkVersion: string;

    public get iframeSrc() {
        return this.#iframeSrc;
    }

    public get containerEl() {
        return this.#iframeEl || this.el;
    }

    public get scriptUrls() {
        return this.options.scriptUrls;
    }

    public get isDestroyed() {
        return this.#destroyed;
    }

    constructor(_el: HTMLElement | string, options: PDomOptions | (() => Promise<any>)) {
        if (!_el) {
            throw new Error('Element is required');
        }

        if (typeof _el === 'string') {
            this.el = document.querySelector(_el) as HTMLElement;
            if (!this.el) {
                throw new Error('Element not found');
            }
        } else {
            this.el = _el;
        }

        if (typeof options === 'function') {
            options = { scripts: [options] };
        }
        this.options = options;
        this.options.scriptUrls = this.options.scripts
            .map(s => getScriptUrlFromFunction(s));

        if (this.options.noIframe) {
            return;
        }

        const { nodeOuterHTML, cssText } = getOuterHTMLAndStyleString(this.el);
        this.#iframeSrc = generateIframeSrc(
            options.domainUrl, options.disableOriginAgentCluster);
        this.#iframeEl = this.getIframeEl(this.#iframeSrc);
        this.on('pdom-init', async (data) => {
            this.#shellCapabilities = Array.isArray(data?.capabilities) ? data.capabilities : [];
            const { scriptUrls } = this.options;
            return {
                nodeOuterHTML,
                cssText,
                scriptUrls,
                framework: this.framework,
                frameworkVersion: this.frameworkVersion,
            };
        });

        // Registered once here rather than in render(): every load of the
        // iframe, including reloads, goes through these.
        this.on('pdom-loaded', () => {
            clearTimeout(this.#loadTimer);
            this.#load?.resolve();
            this.onShellLoaded();
        });

        this.on('pdom-error', (data) => {
            // render() has always rejected with the whole message; keep that.
            this.#load?.reject(data);
            this.#emitError(data?.error ?? data);
        });

        this.on('pdom-runtime-error', (data) => {
            this.#emitError(data?.error ?? data);
        });
    }

    /**
     * Method to render the iframe and load the script.
     * @returns Promise<void> which resolves when the iframe is loaded and rejects in case of an error.
     *
     * Calling it again reloads the iframe.
     */
    public render() {
        if (this.#destroyed) {
            return Promise.reject(destroyedError());
        }
        if (this.options.noIframe) {
            return this.#untilDestroyed(this.renderNoIframe());
        }

        // Drop the listener from a previous render() so it isn't added twice.
        this.#unsubscribeFromIframeMessages?.();
        clearTimeout(this.#loadTimer);

        const previous = this.#load;
        const load = createDeferred();
        this.#load = load;
        if (previous && !previous.settled) {
            // A render() that is still waiting settles with this one.
            load.promise.then(previous.resolve, previous.reject);
        }

        this.#iframeEl.onerror = (err) => load.reject(err);
        this.el.replaceChildren(this.#iframeEl);
        this.subscribeToIframeMessages();

        const { loadTimeoutMs } = this.options;
        if (typeof loadTimeoutMs === 'number' && loadTimeoutMs > 0) {
            this.#loadTimer = setTimeout(() => {
                load.reject(new Error(`PDom: the iframe did not load within ${loadTimeoutMs}ms`));
            }, loadTimeoutMs);
        }
        return load.promise;
    }

    private async renderNoIframe() {
        for (const scriptUrl of this.options.scriptUrls) {
            await import(
                /* @vite-ignore */
                scriptUrl
            );
        }
    }

    private getIframeEl(iframeSrc: string) {
        const iframe = document.createElement('iframe');
        iframe.src = iframeSrc;
        iframe.style.width = '100%';
        iframe.style.height = '100%';
        iframe.style.border = 'none';
        iframe.style.overflow = 'hidden';
        return iframe;
    }

    private subscribeToIframeMessages() {
        this.#unsubscribeFromIframeMessages = this.#listen((data) => {
            return this.executeCallbacks(data);
        });
    }

    private async executeCallbacks(data) {
        const callbacks = data?._type && this.callbacks[data._type];
        if (!callbacks?.length) {
            return ON_MESSAGE_CALLBACK_SKIP_PROCESSING;
        }
        return firstFulfilled<any>(callbacks.map(cb => Promise.resolve().then(() => cb(data))));
    }

    private on(type: string, cb: Function) {
        if (!this.callbacks[type]) {
            this.callbacks[type] = [];
        }
        this.callbacks[type].push(cb);
    }

    /**
     * Listens for messages from this instance's iframe. The sender is checked
     * against the iframe's current window on every message, so this keeps
     * working if the iframe is reloaded or moved in the DOM.
     */
    #listen(cb: MessageCallback, onReplyError?: ReplyErrorHandler) {
        const handler = async (event: MessageEvent) => {
            const iframeWindow = this.#iframeEl?.contentWindow;
            if (!iframeWindow || event.source !== iframeWindow) {
                return;
            }
            let response;
            try {
                response = await cb(event.data);
            } catch (err) {
                if (!onReplyError) {
                    throw err;
                }
                response = onReplyError(err);
            }
            if (response === ON_MESSAGE_CALLBACK_SKIP_PROCESSING) {
                return;
            }
            const port = event.ports[0];
            if (!port) {
                return;
            }
            try {
                port.postMessage(response);
            } catch (err) {
                // For example, a DataCloneError for a result that can't be copied.
                if (!onReplyError) {
                    throw err;
                }
                port.postMessage(onReplyError(err));
            }
        };
        window.addEventListener('message', handler);
        return () => window.removeEventListener('message', handler);
    }

    /**
     * Like `onMessage`, with a handler for callbacks that throw. Removed by `destroy()`.
     */
    protected subscribe(cb: MessageCallback, onReplyError?: ReplyErrorHandler) {
        if (this.#destroyed) {
            return () => { };
        }
        return this.#track(this.#listen(cb, onReplyError));
    }

    #track(unsubscribe: () => void) {
        const tracked = () => {
            this.#subscriptions.delete(tracked);
            unsubscribe();
        };
        this.#subscriptions.add(tracked);
        return tracked;
    }

    /**
     * Whether the shell inside the iframe said it supports `capability`
     * during its most recent handshake.
     */
    protected supportsShellCapability(capability: string) {
        return this.#shellCapabilities.includes(capability);
    }

    /**
     * Called each time the iframe reports it has loaded, including after a
     * reload. Subclasses override it to send their state again.
     */
    protected onShellLoaded() { }

    public async sendMessage(data: any) {
        if (this.#destroyed) {
            throw destroyedError();
        }
        if (this.options.noIframe) {
            throw new Error('PDom: sendMessage() is not available in noIframe mode');
        }
        if (!this.#load) {
            throw new Error('PDom: call render() before sendMessage()');
        }
        const load = this.#load.promise;
        return this.#untilDestroyed((async () => {
            await load;
            return sendMessage(this.#iframeEl, data, {
                origin: this.#iframeSrc,
                endpoint: 'parent'
            });
        })());
    }

    /**
     * Subscribe to messages from the iframe. Returns a function that
     * unsubscribes. All subscriptions are removed by `destroy()`.
     *
     * Not available in `noIframe` mode, where it throws.
     */
    public onMessage(cb: (data) => any) {
        if (this.options.noIframe) {
            throw new Error('PDom: onMessage() is not available in noIframe mode');
        }
        if (this.#destroyed) {
            return () => { };
        }
        return this.#track(this.#listen(cb));
    }

    /**
     * Subscribe to errors reported by the iframe: uncaught errors and
     * unhandled promise rejections, before or after it loaded. Returns a
     * function that unsubscribes.
     */
    public onError(cb: (err: PDomError) => void) {
        if (this.#destroyed) {
            return () => { };
        }
        this.#errorListeners.add(cb);
        return () => {
            this.#errorListeners.delete(cb);
        };
    }

    #emitError(err: PDomError) {
        this.#errorListeners.forEach(cb => {
            try {
                cb(err);
            } catch (listenerErr) {
                console.error(listenerErr);
            }
        });
    }

    /**
     * Wraps `promise` so it rejects if this instance is destroyed first.
     */
    #untilDestroyed<T>(promise: Promise<T>): Promise<T> {
        return new Promise<T>((resolve, reject) => {
            this.#pendingRejects.add(reject);
            promise.then(resolve, reject).finally(() => {
                this.#pendingRejects.delete(reject);
            });
        });
    }

    /**
     * Stops all communication with the iframe and removes it from the page.
     * A pending `render()`, and any `sendMessage()` still waiting for a
     * reply, reject. Subscriptions made with `onMessage` and `onError` are
     * removed.
     */
    public destroy() {
        if (this.#destroyed) {
            return;
        }
        this.#destroyed = true;
        clearTimeout(this.#loadTimer);

        this.#unsubscribeFromIframeMessages?.();
        this.#unsubscribeFromIframeMessages = undefined;
        [...this.#subscriptions].forEach(unsubscribe => unsubscribe());
        this.#errorListeners.clear();
        this.callbacks = {};

        const err = destroyedError();
        if (this.#load && !this.#load.settled) {
            this.#load.reject(err);
        }
        [...this.#pendingRejects].forEach(reject => reject(err));
        this.#pendingRejects.clear();

        this.#iframeEl?.remove();
    }
}

function destroyedError() {
    return new Error('PDom: this instance has been destroyed');
}

function getOuterHTMLAndStyleString(el: HTMLElement) {
    const nodeOuterHTML = el.outerHTML;
    const styles = getComputedStyle(el);
    let cssText = '';
    for (let i = 0; i < styles.length; i++) {
        const prop = styles[i];
        cssText += `${prop}: ${styles.getPropertyValue(prop)};`;
    }
    return { nodeOuterHTML, cssText };
}

export { ON_MESSAGE_CALLBACK_SKIP_PROCESSING };
