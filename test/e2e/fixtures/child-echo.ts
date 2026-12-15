import { onMessage, sendMessage, ON_MESSAGE_CALLBACK_SKIP_PROCESSING } from 'promise-postmessage';

// Runs inside the iframe. Answers the commands the e2e tests send.
const log: any[] = [];

onMessage((message) => {
    switch (message?.type) {
        case 'echo':
            log.push(message.payload);
            return { echoed: message.payload };
        case 'log':
            return log;
        case 'inspect':
            return {
                origin: location.origin,
                originAgentCluster: (window as any).originAgentCluster,
                root: document.querySelector('[data-kind="pdom-root"]')?.id ?? null,
            };
        case 'throw-later':
            setTimeout(() => { throw new Error('late boom'); });
            return 'ok';
        case 'reject-later':
            Promise.reject(new Error('late rejection'));
            return 'ok';
        case 'call-parent':
            return sendMessage(window.parent, { payload: message.payload }, { origin: '*' });
        case 'never':
            return ON_MESSAGE_CALLBACK_SKIP_PROCESSING;
        default:
            return ON_MESSAGE_CALLBACK_SKIP_PROCESSING;
    }
}, window.parent, 'child');
