import { base64Of } from '@ruimte/contracts/base64';

/* What a page's `@font-face` rules say, read from their text, for whatever takes a face along as a data URL. */

export const CSS_URL = /url\(\s*(['"]?)(.*?)\1\s*\)/g;

/* Every relative `url()` of a rule made absolute against its sheet; a data URL and a fragment (an SVG paint) stay. */
export function absoluteUrls(cssText: string, base: string): string {
    return cssText.replace(CSS_URL, (whole, quote: string, url: string) => {
        if (url === '' || url.startsWith('data:') || url.startsWith('#')) {
            return whole;
        }
        try {
            return `url(${quote || '"'}${new URL(url, base).href}${quote || '"'})`;
        } catch {
            return whole;
        }
    });
}

/* A family as two rules or a stack may write it, without its quotes and in one case. */
export function familyName(family: string): string {
    return family
        .trim()
        .replace(/^['"]|['"]$/g, '')
        .toLowerCase();
}

export function normalWeight(weight: string): string {
    const value = weight.trim().toLowerCase();
    if (value === '' || value === 'normal') {
        return '400';
    }
    if (value === 'bold') {
        return '700';
    }
    return value;
}

/* The descriptors of an `@font-face` rule in order, split on the semicolons outside quotes and parentheses. */
export function fontDescriptors(ruleText: string): [string, string][] {
    const open = ruleText.indexOf('{');
    const close = ruleText.lastIndexOf('}');
    const body = open === -1 ? '' : ruleText.slice(open + 1, close === -1 ? undefined : close);
    const parts: string[] = [];
    let depth = 0;
    let quote: string | null = null;
    let start = 0;

    for (let i = 0; i < body.length; i++) {
        const char = body[i];
        if (quote !== null) {
            if (char === '\\') {
                i++;
            } else if (char === quote) {
                quote = null;
            }
        } else if (char === '"' || char === "'") {
            quote = char;
        } else if (char === '(') {
            depth++;
        } else if (char === ')') {
            depth = Math.max(0, depth - 1);
        } else if (char === ';' && depth === 0) {
            parts.push(body.slice(start, i));
            start = i + 1;
        }
    }
    parts.push(body.slice(start));

    return parts
        .map((part) => {
            const colon = part.indexOf(':');
            return colon === -1 ? null : ([part.slice(0, colon).trim().toLowerCase(), part.slice(colon + 1).trim()] as [string, string]);
        })
        .filter((entry): entry is [string, string] => entry !== null && entry[0] !== '');
}

export function firstSource(src: string): { url: string; format: string } | null {
    const match = /url\(\s*(['"]?)(.*?)\1\s*\)\s*(format\([^)]*\))?/.exec(src);
    if (match === null || match[2] === '') {
        return null;
    }
    return { url: match[2], format: match[3] ?? '' };
}

export async function dataUrlOf(blob: Blob): Promise<string> {
    const type = blob.type === '' ? 'application/octet-stream' : blob.type;
    return `data:${type};base64,${base64Of(new Uint8Array(await blob.arrayBuffer()))}`;
}
