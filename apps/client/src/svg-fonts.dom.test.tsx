import { describe, expect, test } from 'bun:test';
import { embedSvgFonts, type SvgFontDeps } from './svg-fonts';

const LATIN = 'U+0000-00FF,U+0131,U+2000-206F';
const LATIN_EXT = 'U+0100-02BA,U+1E00-1E9F';

function rule(family: string, file: string, more: Record<string, string> = {}): string {
    const descriptors = { 'font-family': family, 'font-style': 'normal', 'font-weight': '400', src: `url("./files/${file}.woff2") format("woff2")`, ...more };

    return `@font-face { ${Object.entries(descriptors)
        .map(([name, value]) => `${name}: ${value};`)
        .join(' ')} }`;
}

function sheetOf(...rules: string[]): CSSStyleSheet {
    return { href: 'app://ruimte/assets/fonts.css', cssRules: rules.map((cssText) => ({ cssText })) } as unknown as CSSStyleSheet;
}

const foreignSheet = {
    href: 'https://cdn.example/x.css',
    get cssRules(): never {
        throw new DOMException('cross-origin', 'SecurityError');
    }
} as unknown as CSSStyleSheet;

const FONTS = sheetOf(
    '.text { color: red; }',
    rule('Kalam', 'kalam-latin', { 'unicode-range': LATIN }),
    rule('Kalam', 'kalam-latin-ext', { 'unicode-range': LATIN_EXT }),
    rule('"Geist Variable"', 'geist-latin', { 'font-weight': '100 900', 'unicode-range': LATIN }),
    rule('Split', 'split-regular'),
    rule('Split', 'split-bold', { 'font-weight': 'bold' }),
    rule('Split', 'split-italic', { 'font-style': 'italic' })
);

function depsOf(overrides: Partial<SvgFontDeps> = {}): Partial<SvgFontDeps> & { fetched: string[] } {
    const fetched: string[] = [];

    return {
        fetched,
        fetchBlob: async (url) => {
            fetched.push(url.slice(url.lastIndexOf('/') + 1));
            return new Blob([url], { type: 'font/woff2' });
        },
        styleSheets: () => [foreignSheet, FONTS],
        baseUrl: 'app://ruimte/index.html',
        ...overrides
    };
}

function picture(...texts: string[]): string {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">${texts.join('')}</svg>`;
}

const HAND = 'font-family="Kalam, &quot;Comic Sans MS&quot;, cursive"';

function facesIn(svg: string): string[] {
    const page = new DOMParser().parseFromString(svg, 'image/svg+xml');

    return [...page.querySelectorAll('style')].flatMap((style) => (style.textContent ?? '').match(/@font-face \{[^}]*\}/g) ?? []);
}

describe('the fonts of a saved SVG', () => {
    test('takes the face its text is set in along, once, right inside the root', async () => {
        const deps = depsOf();
        const svg = await embedSvgFonts(picture(`<text ${HAND}><tspan>Hello</tspan></text>`, `<text ${HAND}>again</text>`), deps);
        const faces = facesIn(svg);

        expect(deps.fetched).toEqual(['kalam-latin.woff2']);
        expect(faces).toHaveLength(1);
        expect(faces[0]).toContain(`url("data:font/woff2;base64,${btoa('app://ruimte/assets/files/kalam-latin.woff2')}") format("woff2")`);
        expect(faces[0]).toContain('font-family: Kalam;');
        expect(svg).toMatch(/^<svg [^>]*><defs><style>@font-face/);
        expect(svg).not.toContain('app://');
    });

    test('takes only the subsets that hold a character of the text', async () => {
        const deps = depsOf();

        await embedSvgFonts(picture(`<text ${HAND}>Łódź</text>`), deps);

        expect(deps.fetched).toEqual(['kalam-latin.woff2', 'kalam-latin-ext.woff2']);
    });

    test('takes the last declared of two subsets that hold a character, the one a browser draws it from', async () => {
        const deps = depsOf({
            styleSheets: () => [
                sheetOf(
                    rule('Overlap', 'vietnamese', { 'unicode-range': 'U+0102-0103,U+1EA0-1EF9' }),
                    rule('Overlap', 'latin-ext', { 'unicode-range': LATIN_EXT }),
                    rule('Overlap', 'latin', { 'unicode-range': LATIN })
                )
            ]
        });

        await embedSvgFonts(picture('<text font-family="Overlap">Bună</text>'), deps);

        expect(deps.fetched).toEqual(['latin-ext.woff2', 'latin.woff2']);
    });

    test('reads the font a text inherits, as a diagram and a picture inside a canvas name it', async () => {
        const deps = depsOf();
        const nested = `<svg font-family="&quot;Geist Variable&quot;, sans-serif"><g><text font-weight="600">Ask</text></g></svg>`;
        const svg = await embedSvgFonts(picture(nested), deps);

        expect(deps.fetched).toEqual(['geist-latin.woff2']);
        expect(facesIn(svg)[0]).toContain('font-weight: 100 900;');
        expect(svg.match(/<style>/g)).toHaveLength(1);
        expect(svg.indexOf('<style>')).toBeLessThan(svg.indexOf('font-family="&quot;Geist'));
    });

    test('picks the face nearest the weight and style of the text', async () => {
        const deps = depsOf();

        await embedSvgFonts(picture('<text font-family="Split" font-weight="600">a</text>', '<text font-family="Split" font-style="italic">b</text>'), deps);

        expect(deps.fetched).toEqual(['split-bold.woff2', 'split-italic.woff2']);
    });

    test('leaves a picture alone whose text is in a system font first, or that holds no text', async () => {
        const deps = depsOf();
        const system = picture('<text font-family="-apple-system, Kalam, sans-serif">Hello</text>');
        const shapes = picture('<path d="M0 0"/>');

        expect(await embedSvgFonts(system, deps)).toBe(system);
        expect(await embedSvgFonts(shapes, deps)).toBe(shapes);
        expect(deps.fetched).toEqual([]);
    });

    test('keeps the name of a face that cannot be fetched, and still saves the picture', async () => {
        const svg = picture(`<text ${HAND}>Hello</text>`);
        const deps = depsOf({
            fetchBlob: async () => {
                throw new Error('404 Not Found');
            }
        });

        expect(await embedSvgFonts(svg, deps)).toBe(svg);
    });
});
