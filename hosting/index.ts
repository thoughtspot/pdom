import { onMessage, sendMessage, ON_MESSAGE_CALLBACK_SKIP_PROCESSING } from 'promise-postmessage';
import { inject } from "@vercel/analytics"
inject();

// This shell is shared by every published library version, so changes to
// the messages it sends or accepts must keep working with older libraries.

// Features beyond the original protocol, sent with pdom-init. Older
// libraries ignore the field; newer ones only use what is listed here.
const CAPABILITIES = ['callback-errors'];
// Wraps an error thrown by a parent callback. Must match library/react.tsx.
const CALLBACK_ERROR_KEY = '__pdomCallbackError__';

const params = new URLSearchParams(window.location.search);
const host = params.get('host') as string;
const scheme = params.get('scheme');
const hostOrigin = `${scheme}://${host}`;

function postToHost(message) {
    // Never throw from here: this is called from the error handlers below,
    // and a throw would report a new error.
    try {
        sendMessage(window.parent, message, { origin: hostOrigin }).catch(() => { });
    } catch (e) {
        // noop
    }
}

function deserializeError(error) {
    const err = new Error(error?.message);
    if (error?.name) {
        err.name = error.name;
    }
    if (error?.stack) {
        err.stack = error.stack;
    }
    return err;
}

const defaultRunner = async (scriptUrls) => {
    for (const scriptUrl of scriptUrls) {
        await import(/* @vite-ignore */ scriptUrl);
    }
}

const FrameworkRunners = {
    'react': async ([app], version, targetEl: HTMLElement) => {
        const { default: React } = await import(
            /* @vite-ignore */
            `https://esm.sh/stable/react@${version}/es2022/react.mjs`
        );
        const { default: ReactDOM } = await import(
            /* @vite-ignore */
            `https://esm.sh/stable/react-dom@${version}/es2022/client.js`
        );
        const { default: App } = await import(/* @vite-ignore */ app);
        const callbacks = {};
        function getProps(props) {
            const newProps = {};
            for (const key in props) {
                const value = props[key];
                if (value === '__function__') {
                    newProps[key] = callbacks[key] || (async (...args) => {
                        const response = await sendMessage(window.parent, {
                            _type: 'pdom-callback',
                            callbackId: key,
                            args,
                        }, { origin: hostOrigin });
                        if (response && typeof response === 'object' && CALLBACK_ERROR_KEY in response) {
                            throw deserializeError(response[CALLBACK_ERROR_KEY]);
                        }
                        return response;
                    });
                    callbacks[key] = newProps[key];
                } else {
                    newProps[key] = value;
                }
            }
            return newProps;
        }


        const root = ReactDOM.createRoot(targetEl);
        onMessage((message) => {
            if (message._type === 'pdom-props') {
                root.render(React.createElement(App, getProps(message.props)));
            } else {
                return ON_MESSAGE_CALLBACK_SKIP_PROCESSING;
            }
        }, window.parent, 'child')
    },
}

function createElement(nodeOuterHTML) {
    const template = document.createElement('template');
    template.innerHTML = nodeOuterHTML;
    const fragment = template.content;
    const targetEl = fragment.firstElementChild as HTMLElement;
    targetEl.style.width = '100%';
    targetEl.style.height = '100%';
    document.body.appendChild(fragment);
    return targetEl;
}


window.addEventListener('error', (e) => {
    postToHost({
        _type: 'pdom-error',
        error: {
            message: e.message,
            type: e.type,
        }
    });
});

window.addEventListener('unhandledrejection', (e) => {
    // A separate message type: older libraries ignore it, where a pdom-error
    // would make their render() reject.
    const reason = e.reason;
    postToHost({
        _type: 'pdom-runtime-error',
        error: {
            message: reason instanceof Error ? reason.message : String(reason),
            type: e.type,
        }
    });
});

const reponse = await sendMessage(window.parent, { _type: 'pdom-init', capabilities: CAPABILITIES }, {
    origin: hostOrigin,
    needsResponse: true,
    isValidResponse(data) {
        return !!data && !!data["nodeOuterHTML"];
    },
});
const {
    nodeOuterHTML,
    scriptUrls,
    framework,
    frameworkVersion
} = reponse;
const targetEl = createElement(nodeOuterHTML);
const fqnScriptUrls = scriptUrls.map(scriptUrl => (scriptUrl.startsWith('http'))
    ? scriptUrl
    : new URL(scriptUrl, hostOrigin).href);

const runner = FrameworkRunners[framework] || defaultRunner;
await runner(fqnScriptUrls, frameworkVersion, targetEl);

sendMessage(window.parent, { _type: 'pdom-loaded' }, {
    origin: hostOrigin,
});
