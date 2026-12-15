
<p align="center">
<img width="84" height="84" src="https://cdn.jsdelivr.net/gh/pdomdev/pdom/assets/pdom.svg" />
</p>
<br/>

# Parallel DOM  [![npm version](https://badge.fury.io/js/parallel-dom.svg)](https://badge.fury.io/js/parallel-dom)

Make your apps faster, parallelize away heavy DOM operations.

<br/>

* [Usage](#usage)
    * [Javascript](#javascript)
    * [API](#api)
    * [React](#react)
        * [React limitations](#react-limitations)
* [Under the hood](#under-the-hood)
* [Supported Browsers](#supported-browsers)
* [Self hosted](#self-hosted)
    * [Vercel](#vercel)
    * [Your own infrastructure](#your-own-infrastructure)
        * [Domain and header configuration](#domain-and-header-configuration)
* [Development](#development)
* [FAQ](#faq)

## Usage

```
$ npm i parallel-dom
```

### Javascript

[Example](https://github.com/pdomdev/pdom/tree/main/demo/parallel) | [Demo](https://demo.pdom.dev/parallel/)

```js
import PDom from 'parallel-dom';

const pdom = new PDom(
    // The root, the subtree will be 
    // made parallel.
    '#root', 

    // Javascript entry point of the script 
    // to run parallely inside the parallel subtree.
    () => import('path/to/script/which/runs/in/parallel') 
);
pdom.render();
```

### API

```js
const pdom = new PDom('#root', {
    // Scripts to run in the iframe, in order. A function containing a dynamic
    // import, or a URL string. Some bundlers (e.g. webpack) rewrite dynamic
    // imports; with those, pass a string:
    // new URL('./script.js', import.meta.url).href
    scripts: [() => import('./script')],
    // Optional: where the shell is hosted (see Self hosted).
    // Default: a random subdomain of pdom.dev.
    domainUrl: 'https://pdom.example.com',
    // Optional: reject render() if the iframe hasn't loaded in time.
    // Default: no timeout.
    loadTimeoutMs: 10000,
});

// Resolves when the scripts have run in the iframe. Rejects if one throws.
// Calling it again reloads the iframe.
await pdom.render();

// Send a message to the iframe and wait for its reply.
// Rejects if called before render().
const reply = await pdom.sendMessage({ type: 'hello' });

// Messages from the iframe. The return value is sent back as the reply.
const unsubscribe = pdom.onMessage((data) => ({ ok: true }));

// Uncaught errors and unhandled promise rejections in the iframe,
// including after it has loaded.
pdom.onError((err) => console.warn(err.message));

// Removes the iframe and all subscriptions. A pending render(), and any
// sendMessage() still waiting for a reply, reject.
pdom.destroy();
```

With `noIframe: true` the scripts run on the main thread instead, and `sendMessage()` and `onMessage()` are not available.

### React


[Example](https://github.com/pdomdev/pdom/tree/main/demo/react) | [Demo](https://demo.pdom.dev/react/)

```jsx
// parallel-component.tsx
const ParallelComponent = ({ prop1, onCallback }) => {
    // heavy operations.
    // ...
    return <button onClick={onCallback}>{prop1}</button>
}
```

```jsx
import PDom from 'parallel-dom/react';

const ParallelComponent = PDom(() => import('./parallel-component'));

export const App = () => {
    const [p1, setP1] = useState('');
    return <>
        ...
        <ParallelComponent prop1={p1} onCallback={cb} />
    </>
}
```

`PDom()` takes an optional second argument: `{ domainUrl, loadTimeoutMs, onError }`. `onError` receives load errors (default: `console.error`). A `ref` on the component gives you the underlying `PDom` instance.

#### React limitations

1. Requires React 18 or later.
2. Not supported: unserializable props (JSX in props, functions nested inside objects, etc.).
3. Callbacks in props are supported, but inside the iframe they are all async. If the callback throws in the app, the promise rejects in the iframe.
4. The component inside the iframe is rendered with its own copy of React, loaded from esm.sh, so components that use hooks don't work yet ("Invalid hook call").


## Under the hood

![](assets/how-it-works.png)

1. Creates a dummy shell iframe on a subdomain.
2. Passes the scriptUrl and creates a clone of the passed DOM element to the above frame.
3. The iframe loads and runs the script.
4. Since, iframe is cross origin, the browser creates a dedicated process for it.
5. We use `origin-agent-cluster` header to enable multiple `PDom` to have their own dedicated subframe process.

For more details:

- [Performance isolation with the Origin-Agent-Cluster header](https://web.dev/articles/origin-agent-cluster)


## Supported Browsers

- Chrome
- Edge

Degrades to single threaded, on unsupported browsers.

## Self hosted

You can host PDom on your own if you want to avoid using the `pdom.dev` domain for some reason.

### Vercel
Quick deploy on Vercel.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpdomdev%2Fpdom&project-name=pdom&redirect-url=pdom.dev&build-command=npm%20run%20build&output-directory=dist)

### Your own infrastructure

1. `git clone https://github.com/pdomdev/pdom`
2. `cd pdom`
3. `npm i`
4. `npm run build`
5. Serve the `dist` folder with your own static server (like nginx). Or could use [http-server](https://www.npmjs.com/package/http-server).
6. You could also do `npm run dev` to run a local development server.

### Domain and header configuration

- Configure the web server to add the following response header (Already done in the above template for vercel):

```
Origin-Agent-Cluster: ?1
```

- Configure a wildcard subdomain, with your DNS. [Here](docs/wildcard.md) is some documentation on how to do this with common Domain providers.


## Development

```
$ npm test            # typecheck and unit tests (Vitest)
$ npm run test:e2e    # browser tests (Playwright), first: npx playwright install chromium
```

The browser tests run the library and the shell (`hosting/`) on two local origins, so the iframe is cross-origin as in production. They also pair the current code with the 0.11.0 release in both directions: pdom.dev serves one shell to every published version, so changes to the shell must keep working with older libraries.

## FAQ

- What are you talking about ? iFrames suck!

iFrames were once insecure and often used for nefarious purposes. Browser makers have introduced many new security requirements as either defaults or even removed the older insecure ways entirely. The technology has advanced significantly. Some of the ways PDom keeps the iframes secure:

```
Cross-origin isolation:

The iframe is served from a different origin than
your app, so the browser's same-origin policy keeps
it from reading your page, its DOM, cookies or storage.
They only talk through postMessage.
```
```    
In browser script injection: 

Your javascript is never hosted on PDom server. 
Its injected at runtime by your parent application to the frame.
```
<br/>

- I don't trust a third party domain. Can I host this myself ?

Absolutely! The whole thing is open source, and we have included documentation on how to host this yourself. We have also built a Vercel template for you to quickly deploy the service if you use Vercel.

FWIW, you could use any static hosting provider, like github pages, netlify etc. As PDom does not really need a backend server, it's purely client.
