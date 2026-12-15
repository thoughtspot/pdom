import CurrentPDom from '../../../library/index';
import LegacyPDom from './legacy-0.11.0/library/index';

// Test harness: tests drive PDom instances through window.harness, by id.
// ?lib=legacy uses the 0.11.0 library; ?shell=legacy the 0.11.0 shell.
const query = new URLSearchParams(location.search);
const PDom: typeof CurrentPDom = query.get('lib') === 'legacy' ? LegacyPDom as any : CurrentPDom;
const SHELL = query.get('shell') === 'legacy' ? 'http://127.0.0.1:5185/' : 'http://127.0.0.1:5184/';
const instances: Record<string, CurrentPDom> = {};
const events: Record<string, any[]> = {};

function describe(err: any) {
    return err?.message ?? err?.error?.message ?? String(err);
}

(window as any).harness = {
    create(id: string, script: string, options: Record<string, any> = {}) {
        const el = document.createElement('div');
        el.id = id;
        el.dataset.kind = 'pdom-root';
        el.style.cssText = 'width: 200px; height: 100px';
        document.body.append(el);
        const pdom = new PDom(el, {
            scripts: [new URL(script, location.href).href],
            domainUrl: SHELL,
            ...options,
        });
        instances[id] = pdom;
        events[id] = [];
        // onError is new; the 0.11.0 library doesn't have it.
        pdom.onError?.(err => events[id].push({ kind: 'error', message: err.message, type: err.type }));
        return pdom.iframeSrc;
    },
    render(id: string) {
        return instances[id].render().then(() => 'loaded', err => ({ rejected: describe(err) }));
    },
    send(id: string, message: any) {
        return instances[id].sendMessage(message);
    },
    sendSettled(id: string, message: any) {
        return instances[id].sendMessage(message).then(
            value => ({ value }), err => ({ rejected: describe(err) }));
    },
    listen(id: string) {
        instances[id].onMessage((message) => {
            events[id].push({ kind: 'message', message });
            return { ack: message.payload };
        });
    },
    events(id: string) {
        return events[id];
    },
    destroy(id: string) {
        instances[id].destroy();
    },
};
