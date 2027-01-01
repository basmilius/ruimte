import { describe, expect, test } from 'bun:test';

const STYLES = await Bun.file(new URL('./styles.css', import.meta.url)).text();

/* The custom properties of every rule with this selector, by name. */
function tokensOf(selector: string): Map<string, string> {
    const blocks = [...STYLES.matchAll(/^([^\s@/][^{}]*?) \{\n([\s\S]*?)^\}/gm)].filter(([, selectors]) => selectors!.split(/,\s*/).includes(selector));

    return new Map(blocks.flatMap(([, , body]) => [...body!.matchAll(/^ {4}(--[\w-]+): ([^;]+);/gm)].map(([, name, value]) => [name!, value!] as const)));
}

describe('the tokens of a theme', () => {
    test('one that reads another is declared for the dark theme too, so a dark export from a light window does not inherit its color', () => {
        const light = tokensOf("[data-theme='light']");
        const dark = new Set([...tokensOf("[data-theme='dark']").keys(), ...tokensOf('[data-theme]').keys()]);

        expect([...light].filter(([name, value]) => value.includes('var(--') && !dark.has(name)).map(([name]) => name)).toEqual([]);
        expect(light.size).toBeGreaterThan(50);
        expect([...dark]).toContain('--draw-ink');
    });
});
