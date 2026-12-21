import { describe, expect, test } from 'bun:test';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeKindSchema } from '@ruimte/contracts';
import { parseSync, Visitor } from 'oxc-parser';
import { NAMESPACES } from '@/i18n/namespaces';
import { APP_LANGUAGES, FALLBACK_LANGUAGE } from '@/state/languages';

const HERE = fileURLToPath(new URL('.', import.meta.url));
function localeDir(language: string): string {
    return join(HERE, 'locales', language);
}

async function read(language: string, namespace: string): Promise<Record<string, unknown>> {
    const file = Bun.file(join(localeDir(language), `${namespace}.json`));
    return (await file.json()) as Record<string, unknown>;
}

/* Every key a file holds, flattened, so two languages compare as two lists and not as two trees. */
function keysOf(value: unknown, prefix = ''): string[] {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return [prefix];
    }
    return Object.entries(value).flatMap(([key, child]) => keysOf(child, prefix === '' ? key : `${prefix}.${key}`));
}

function strings(value: unknown, prefix = ''): Array<[string, string]> {
    if (typeof value === 'string') {
        return [[prefix, value]];
    }
    if (typeof value !== 'object' || value === null) {
        return [];
    }
    return Object.entries(value).flatMap(([key, child]) => strings(child, prefix === '' ? key : `${prefix}.${key}`));
}

/*
 * The keys an object in the file names twice. A parser keeps the last and drops the first without a
 * word, so a block of words disappears while the file still reads as valid.
 */
function repeatedKeys(text: string): string[] {
    const open: Array<Set<string>> = [];
    const repeated: string[] = [];
    // A whole string is one match, so a brace inside a value ("{{count}}") never opens an object.
    for (const match of text.matchAll(/"((?:[^"\\]|\\.)*)"(\s*:)?|[{}]/g)) {
        if (match[0] === '{') {
            open.push(new Set());
        } else if (match[0] === '}') {
            open.pop();
        } else if (match[2] !== undefined) {
            const keys = open.at(-1);
            const key = match[1]!;
            if (keys?.has(key)) {
                repeated.push(key);
            }
            keys?.add(key);
        }
    }
    return repeated;
}

function namespacesOn(language: string): string[] {
    return readdirSync(localeDir(language))
        .filter((name) => name.endsWith('.json'))
        .map((name) => name.slice(0, -'.json'.length))
        .sort();
}

describe('the translation files', () => {
    test('are named after a namespace the app knows', () => {
        for (const language of APP_LANGUAGES) {
            for (const namespace of namespacesOn(language)) {
                expect(NAMESPACES).toContain(namespace as (typeof NAMESPACES)[number]);
            }
        }
    });

    test('are the same set in every language', () => {
        const english = namespacesOn(FALLBACK_LANGUAGE);
        for (const language of APP_LANGUAGES) {
            expect(namespacesOn(language)).toEqual(english);
        }
    });

    /* A key missing from one language reads English mid-sentence; a key only another language has is never drawn. */
    test('hold the same keys in every language', async () => {
        for (const namespace of namespacesOn(FALLBACK_LANGUAGE)) {
            const english = keysOf(await read(FALLBACK_LANGUAGE, namespace)).sort();
            for (const language of APP_LANGUAGES) {
                if (language === FALLBACK_LANGUAGE) {
                    continue;
                }
                expect({ namespace, language, keys: keysOf(await read(language, namespace)).sort() }).toEqual({ namespace, language, keys: english });
            }
        }
    });

    /* The key is built from the kind, so a new kind without a name shows the key itself. */
    test('name every kind of node', async () => {
        const { nodeKinds } = await read(FALLBACK_LANGUAGE, 'shell');

        expect(Object.keys(nodeKinds as Record<string, string>)).toEqual(expect.arrayContaining([...NodeKindSchema.options]));
    });

    test('name every key once per object', async () => {
        for (const language of APP_LANGUAGES) {
            for (const namespace of namespacesOn(language)) {
                const text = await Bun.file(join(localeDir(language), `${namespace}.json`)).text();
                expect({ namespace, language, repeated: repeatedKeys(text) }).toEqual({ namespace, language, repeated: [] });
            }
        }
    });

    test('interpolate the same names on both sides', async () => {
        const placeholders = (value: string): string[] => [...value.matchAll(/\{\{(\w+)/g)].map((match) => match[1]!).sort();
        for (const namespace of namespacesOn(FALLBACK_LANGUAGE)) {
            const english = new Map(strings(await read(FALLBACK_LANGUAGE, namespace)));
            for (const language of APP_LANGUAGES) {
                if (language === FALLBACK_LANGUAGE) {
                    continue;
                }
                for (const [key, value] of strings(await read(language, namespace))) {
                    expect({ key, names: placeholders(value) }).toEqual({ key, names: placeholders(english.get(key) ?? '') });
                }
            }
        }
    });

    test('write an ellipsis as one character, never as three dots', async () => {
        for (const language of APP_LANGUAGES) {
            for (const namespace of namespacesOn(language)) {
                const dotted = strings(await read(language, namespace))
                    .filter(([, value]) => value.includes('...'))
                    .map(([key]) => key);
                expect({ namespace, language, dotted }).toEqual({ namespace, language, dotted: [] });
            }
        }
    });
});

test('starter screens keep their visible prose in translation files', async () => {
    for (const path of ['drawing/DrawingView.tsx', 'shell/ProjectStartScreen.tsx', 'agents/ProviderRows.tsx']) {
        const text = await Bun.file(join(HERE, '..', path)).text();
        const prose: string[] = [];
        new Visitor({
            JSXText(node) {
                if (/[a-z]{2}/i.test(node.value)) {
                    prose.push(node.value.trim());
                }
            },
            JSXAttribute(node) {
                if (
                    node.name.type === 'JSXIdentifier' &&
                    ['label', 'aria-label', 'placeholder', 'description'].includes(node.name.name) &&
                    node.value?.type === 'Literal' &&
                    typeof node.value.value === 'string'
                ) {
                    prose.push(node.value.value);
                }
            }
        }).visit(parseSync(path, text).program);
        expect({ path, prose }).toEqual({ path, prose: [] });
    }
});
