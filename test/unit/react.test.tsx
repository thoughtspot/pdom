import React from 'react';
import { act, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PDom, { CALLBACK_ERROR_KEY, PDomReact } from '../../library/react';
import { NO_REPLY, fakeShell, flush } from './fake-shell';

// Built with new Function so Vitest doesn't rewrite the import().
const importChild = new Function('return import("https://app.example/child.js")') as
    () => Promise<{ default: React.FC<{ label: string, onPick: (n: number) => any }> }>;

const Child = PDom(importChild, { domainUrl: 'https://shell.example' });

let shells: ReturnType<typeof fakeShell>[] = [];

function mount(element: React.ReactElement) {
    const ref = React.createRef<PDomReact>();
    const result = render(React.cloneElement(element, { ref } as any));
    const iframe = () => result.container.querySelector('iframe') as HTMLIFrameElement;
    const shell = fakeShell(iframe);
    shells.push(shell);
    return { ...result, ref, iframe, shell };
}

const propsMessages = (shell: ReturnType<typeof fakeShell>) =>
    shell.received.filter(m => m.data?._type === 'pdom-props').map(m => m.data.props);

afterEach(() => {
    shells.forEach(s => s.close());
    shells = [];
});

describe('PDom (React)', () => {
    it('renders an iframe on a random pdom subdomain by default', () => {
        const Default = PDom(importChild);
        const { iframe } = mount(<Default label="a" onPick={() => { }} />);
        expect(new URL(iframe().src).hostname).toMatch(/^[0-9a-f]{8}\.pdom\.dev$/);
    });

    it('sends props once loaded, with functions replaced by a placeholder', async () => {
        const { shell } = mount(<Child label="a" onPick={() => { }} />);
        const init = await shell.load();
        expect(init.framework).toBe('react');
        expect(init.frameworkVersion).toBe(React.version);
        await flush();
        expect(propsMessages(shell)).toEqual([{ label: 'a', onPick: '__function__' }]);
    });

    it('calls the latest callback, not the one from the first render', async () => {
        const first = vi.fn(() => 'first');
        const second = vi.fn(() => 'second');
        const { shell, rerender, ref } = mount(<Child label="a" onPick={first} />);
        await shell.load();
        rerender(<Child label="a" onPick={second} ref={ref} />);

        const reply = await shell.send({ _type: 'pdom-callback', callbackId: 'onPick', args: [3] });
        expect(reply).toBe('second');
        expect(second).toHaveBeenCalledWith(3);
        expect(first).not.toHaveBeenCalled();
    });

    it('sends a callback error to shells that support it', async () => {
        const { shell } = mount(<Child label="a" onPick={() => { throw new TypeError('bad pick'); }} />);
        await shell.load({ capabilities: ['callback-errors'] });
        const reply = await shell.send({ _type: 'pdom-callback', callbackId: 'onPick', args: [] });
        expect(reply[CALLBACK_ERROR_KEY]).toMatchObject({ name: 'TypeError', message: 'bad pick' });
    });

    it('sends an error when the callback result cannot be copied', async () => {
        const { shell } = mount(<Child label="a" onPick={() => () => { }} />);
        await shell.load({ capabilities: ['callback-errors'] });
        const reply = await shell.send({ _type: 'pdom-callback', callbackId: 'onPick', args: [] });
        expect(reply[CALLBACK_ERROR_KEY]).toMatchObject({ name: 'DataCloneError' });
    });

    it('sends props again after the iframe reloads', async () => {
        const { shell, ref } = mount(<Child label="a" onPick={() => { }} />);
        await shell.load();
        await flush();
        expect(propsMessages(shell)).toHaveLength(1);

        act(() => { ref.current!.render(); });
        await shell.load();
        await flush();
        expect(propsMessages(shell)).toEqual([
            { label: 'a', onPick: '__function__' },
            { label: 'a', onPick: '__function__' },
        ]);
    });

    it('gives the instance to object and callback refs, and clears them on unmount', () => {
        const callbackRef = vi.fn();
        const objectRef = React.createRef<PDomReact>();
        const a = render(<Child label="a" onPick={() => { }} ref={objectRef} />);
        const b = render(<Child label="b" onPick={() => { }} ref={callbackRef} />);
        expect(objectRef.current).toBeInstanceOf(PDomReact);
        expect(callbackRef).toHaveBeenLastCalledWith(expect.any(PDomReact));

        a.unmount();
        b.unmount();
        expect(objectRef.current).toBeNull();
        expect(callbackRef).toHaveBeenLastCalledWith(null);
    });

    it('destroys the instance on unmount', async () => {
        const { shell, ref, unmount, iframe } = mount(<Child label="a" onPick={() => 'x'} />);
        await shell.load();
        const instance = ref.current!;
        const iframeWindow = iframe().contentWindow;
        unmount();
        expect(instance.isDestroyed).toBe(true);
        const reply = await shell.send({ _type: 'pdom-callback', callbackId: 'onPick', args: [] }, { source: iframeWindow });
        expect(reply).toBe(NO_REPLY);
    });

    it('keeps a single iframe under StrictMode and logs nothing', async () => {
        const consoleError = vi.spyOn(console, 'error');
        const { container } = render(
            <React.StrictMode>
                <Child label="a" onPick={() => { }} />
            </React.StrictMode>
        );
        await flush();
        expect(container.querySelectorAll('iframe')).toHaveLength(1);
        expect(consoleError).not.toHaveBeenCalled();
    });

    it('reports a failed load once', async () => {
        const onError = vi.fn();
        const Failing = PDom(importChild, { domainUrl: 'https://shell.example', onError });
        const { shell, rerender, ref } = mount(<Failing label="a" onPick={() => { }} />);
        rerender(<Failing label="b" onPick={() => { }} ref={ref} />);
        const message = { _type: 'pdom-error', error: { message: 'boom' } };
        await shell.send(message);
        await flush();
        expect(onError).toHaveBeenCalledTimes(1);
        expect(onError).toHaveBeenCalledWith(message);
    });
});
