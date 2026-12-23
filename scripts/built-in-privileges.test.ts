import { Glob } from 'bun';
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { allowsProposed } from '../packages/contracts/src/extension-providers.ts';

const ROOT = join(import.meta.dir, '..');

/*
 * A built-in gets nothing a third-party extension cannot get, with two exceptions Bas decided on: it may use proposed
 * parts, and only it may add a section of its own to the navigation of Settings. This holds every place in the client,
 * the machine and the shell that reads whether an extension is a built-in, so a third privilege does not slip in: a
 * new place fails here until someone writes down what it grants.
 */
type Grant = 'proposed parts' | 'a section in Settings' | 'nothing';

interface Place {
    // Lines of the file that read it.
    count: number;
    grants: readonly Grant[];
    why: string;
}

const PLACES: Readonly<Record<string, Place>> = {
    'packages/contracts/src/extension-providers.ts': {
        count: 1,
        grants: ['proposed parts'],
        why: '`allowsProposed`, which both hosts and both test hosts ask'
    },
    'apps/client/src/extensions/host/client-api.tsx': {
        count: 3,
        grants: ['a section in Settings', 'proposed parts'],
        why: '`grantsSettingsSection`, the proposed parts of the client in `mayProvide` and `slotsOf`, and the place of what it adds'
    },
    'packages/contracts/src/extension-order.ts': {
        count: 2,
        grants: ['nothing'],
        why: 'the built-ins stand first in every list, which is an order and opens nothing; an extension still sets `order` in a slot'
    },
    'apps/client/src/extensions/host/loads.ts': { count: 1, grants: ['nothing'], why: 'the place of an editor reader among the others' },
    'apps/server/src/extensions/extension-host.ts': { count: 1, grants: ['nothing'], why: 'the place of its tools in the list agents read' },
    'apps/server/src/extensions/provenance.ts': { count: 1, grants: ['nothing'], why: 'the machine names its own built-ins `built-in`' },
    'apps/server/src/extensions/store.ts': { count: 3, grants: ['nothing'], why: 'the store marks what came with the daemon, and lists it first' },
    'apps/client/src/extensions/built-ins.ts': {
        count: 3,
        grants: ['nothing'],
        why: 'the client marks the load of what it ships, and the place of what that adds'
    },
    'apps/client/src/extensions/themes.ts': { count: 3, grants: ['nothing'], why: 'a theme of a built-in is never one whose extension a person removed' },
    'apps/client/src/extensions/installed.ts': { count: 1, grants: ['nothing'], why: 'Settings lists the built-ins a machine named' },
    'apps/client/src/extensions/ExtensionsPane.tsx': { count: 2, grants: ['nothing'], why: 'Settings lists a built-in under Built-in, once' }
};

const SOURCES = ['apps/client/src', 'apps/server/src', 'apps/desktop/src', 'packages/contracts/src', 'packages/extension', 'packages/desktop-bridge/src'];

/* Reading the flag of a load or a stored extension, comparing a provenance with `built-in`, or marking one as such. */
const READS = [/(?<!\.\.)\.builtIn\b(?!['\w])/, /[=!]== 'built-in'/, /'built-in' [=!]==/, /\bisBuiltIn\(/, /\bbuiltIn: true\b/];

function placesNow(): Record<string, number> {
    const found: Record<string, number> = {};

    for (const folder of SOURCES) {
        for (const path of new Glob('**/*.{ts,tsx}').scanSync(join(ROOT, folder))) {
            const file = `${folder}/${path.replaceAll('\\', '/')}`;

            if (/\.test\.tsx?$/.test(file) || file.includes('/generated/') || file.includes('/node_modules/')) {
                continue;
            }

            const count = readFileSync(join(ROOT, file), 'utf8')
                .split('\n')
                .filter((line) => READS.some((read) => read.test(line))).length;

            if (count > 0) {
                found[file] = count;
            }
        }
    }

    return found;
}

describe('what a built-in gets', () => {
    test('is read in these places only, each with what it grants', () => {
        expect(placesNow()).toEqual(Object.fromEntries(Object.entries(PLACES).map(([file, place]) => [file, place.count])));
    });

    test('is proposed parts and a section in Settings, and nothing else', () => {
        const grants = new Set(Object.values(PLACES).flatMap((place) => place.grants));

        expect([...grants].sort()).toEqual(['a section in Settings', 'nothing', 'proposed parts']);
        expect(allowsProposed('built-in')).toBe(true);
        expect(allowsProposed('installed')).toBe(false);
    });
});
