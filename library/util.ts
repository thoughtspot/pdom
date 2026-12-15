const DYNAMIC_IMPORT_RE = /import\([\s\S]*?["'](.+?)["'][\s\S]*?\)/;

// extract the script url from a function which has a dynamic import
// for the script url.
export function getScriptUrlFromFunction(fn: (() => Promise<any>) | string) {
    if (typeof fn === 'string') {
        return fn;
    }
    const match = fn.toString().match(DYNAMIC_IMPORT_RE);
    if (!match) {
        throw new Error(
            'PDom: could not find a dynamic import("...") in the script function. ' +
            'Some bundlers rewrite dynamic imports; pass the script URL as a string instead, ' +
            'e.g. new URL("./script.js", import.meta.url).href');
    }
    return new URL(match[1], import.meta.url).href;
}
