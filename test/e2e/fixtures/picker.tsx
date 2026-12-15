import React from 'react';

// Rendered inside the iframe. Has no hooks: see with-hooks.tsx.
export default function Picker({ label, onPick, onFail }: {
    label: string,
    // Callbacks always return promises in here, whatever they return in the app.
    onPick: (n: number) => any,
    onFail: () => any,
}) {
    const show = (text: string) => {
        document.getElementById('result')!.textContent = text;
    };
    return <div>
        <span id="label">{label}</span>
        <button id="pick" onClick={() => Promise.resolve(onPick(1)).then(r => show(`returned ${r}`))}>pick</button>
        <button id="fail" onClick={() => Promise.resolve(onFail()).then(
            () => show('resolved'),
            (err) => show(`${err.name}: ${err.message}`))}>fail</button>
        <span id="result"></span>
    </div>;
}
