import React from 'react';

export default function WithHooks({ start }: { start: number }) {
    const [n, setN] = React.useState(start);
    return <button id="hooks" onClick={() => setN(n + 1)}>{n}</button>;
}
