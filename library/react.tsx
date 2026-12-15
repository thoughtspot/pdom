import React from 'react';
import PDomClass, { ON_MESSAGE_CALLBACK_SKIP_PROCESSING, PDomOptions, SHELL_CAPABILITIES } from '.';

const FUNCTION_PLACEHOLDER = '__function__';
// Wraps an error thrown by a parent callback. Must match hosting/index.ts.
export const CALLBACK_ERROR_KEY = '__pdomCallbackError__';

export interface PDomReactOptions extends Pick<PDomOptions, 'domainUrl' | 'disableOriginAgentCluster' | 'loadTimeoutMs'> {
    /**
     * Receives errors from loading the iframe or sending it props.
     * Defaults to console.error.
     */
    onError?: (err: any) => void;
}

export class PDomReact extends PDomClass {
    protected framework = 'react';
    protected frameworkVersion = React.version;
    #lastProps: Record<string, any> | undefined;
    #loadCount = 0;
    #loadError: any;

    public render() {
        const loaded = super.render();
        loaded.catch((err) => {
            this.#loadError = err;
        });
        return loaded;
    }

    /**
     * Whether `err` is the error the last `render()` rejected with.
     */
    public isLoadError(err: any) {
        return this.#loadError !== undefined && err === this.#loadError;
    }

    public setProps(props: Record<string, any>) {
        this.#lastProps = props;
        return this.sendMessage({
            _type: 'pdom-props',
            props,
        });
    }

    protected onShellLoaded() {
        this.#loadCount += 1;
        // After a reload the iframe has no props until they next change, so
        // send the last ones again. On the first load, setProps calls are
        // already waiting for it.
        if (this.#loadCount > 1 && this.#lastProps) {
            this.setProps(this.#lastProps).catch(() => { });
        }
    }

    /**
     * Answers callback calls from the iframe with the props `getProps` returns.
     */
    public handleCallbacks(getProps: () => Record<string, any>) {
        return this.subscribe((message) => {
            if (message?._type !== 'pdom-callback') {
                return ON_MESSAGE_CALLBACK_SKIP_PROCESSING;
            }
            const { callbackId, args } = message;
            return getProps()[callbackId](...args);
        }, (err) => {
            // Older shells don't understand the error reply and would pass it
            // to the component as the callback's result, so only send it to
            // shells that said they support it.
            if (!this.supportsShellCapability(SHELL_CAPABILITIES.CALLBACK_ERRORS)) {
                throw err;
            }
            return { [CALLBACK_ERROR_KEY]: serializeError(err) };
        });
    }
}

function serializeError(err: any) {
    if (err instanceof Error) {
        return { name: err.name, message: err.message, stack: err.stack };
    }
    return { name: 'Error', message: String(err) };
}

function serializeProps(props: Record<string, any>) {
    const newProps = {};
    for (const key in props) {
        const value = props[key];
        if (typeof value === 'function') {
            newProps[key] = FUNCTION_PLACEHOLDER;
        } else {
            newProps[key] = value;
        }
    }
    return newProps;
}

function setRef<T>(ref: React.ForwardedRef<T>, value: T | null) {
    if (typeof ref === 'function') {
        ref(value);
    } else if (ref) {
        ref.current = value;
    }
}

function PDom<T extends React.ComponentType<any>>(
    importFn: () => Promise<{ default: T }>,
    options: PDomReactOptions = {},
) {
    type Props = React.ComponentProps<T>;
    const reportError = options.onError ?? ((err) => console.error('[parallel-dom]', err));

    return React.forwardRef<PDomReact, Props>((props, ref) => {
        const containerRef = React.useRef<HTMLDivElement>(null);
        const pDomRef = React.useRef<PDomReact | null>(null);
        const propsRef = React.useRef(props);

        React.useLayoutEffect(() => {
            propsRef.current = props;
        });

        React.useEffect(() => {
            const pDom = new PDomReact(containerRef.current, {
                scripts: [
                    importFn,
                ],
                domainUrl: options.domainUrl,
                disableOriginAgentCluster: options.disableOriginAgentCluster,
                loadTimeoutMs: options.loadTimeoutMs,
            });
            pDomRef.current = pDom;
            setRef(ref, pDom);
            const unsubscribe = pDom.handleCallbacks(() => propsRef.current);
            pDom.render().catch((err) => {
                if (!pDom.isDestroyed) {
                    reportError(err);
                }
            });
            return () => {
                unsubscribe();
                pDom.destroy();
                pDomRef.current = null;
                setRef(ref, null);
            };
        }, []);

        React.useEffect(() => {
            const pDom = pDomRef.current;
            if (!pDom) {
                return;
            }
            pDom.setProps(serializeProps(props)).catch((err) => {
                // A failed load is already reported by render().
                if (!pDom.isDestroyed && !pDom.isLoadError(err)) {
                    reportError(err);
                }
            });
        }, [props]);

        return <div ref={containerRef} className="pdom"></div>
    });
}

export default PDom;
