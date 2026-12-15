import React from 'react';
import { createRoot } from 'react-dom/client';
import CurrentPDom from '../../../library/react';
import LegacyPDom from './legacy-0.11.0/library/react';

// ?lib=legacy uses the 0.11.0 React wrapper, which takes no options and
// doesn't clean up, so it is rendered without StrictMode.
const legacy = new URLSearchParams(location.search).get('lib') === 'legacy';
const SHELL = 'http://127.0.0.1:5184/';
(globalThis as any).__PDOM_TEST_SHELL__ = SHELL;
const PDom: typeof CurrentPDom = legacy ? LegacyPDom as any : CurrentPDom;
const options = { domainUrl: SHELL };
const Picker = PDom(() => import('./picker'), options);
const WithHooks = PDom(() => import('./with-hooks'), options);

function App() {
    const [count, setCount] = React.useState(0);
    const showHooks = new URLSearchParams(location.search).has('hooks');
    return <>
        <output id="count">{count}</output>
        <Picker
            label={`count is ${count}`}
            // Returns a value read from this render, to show which callback ran.
            onPick={(n: number) => {
                setCount(count + n);
                return count + n;
            }}
            onFail={() => {
                throw new RangeError('parent says no');
            }}
        />
        {showHooks && <WithHooks start={5} />}
    </>;
}

createRoot(document.getElementById('app')!).render(
    legacy ? <App /> : <React.StrictMode><App /></React.StrictMode>);
