import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { referenceModules } from './reference-source.ts';
import { parseDeclarations, slotsOf } from './reference.ts';

describe('the reference', () => {
    test('matches the types of @ruimte/extension; run `bun run --cwd apps/site reference` after changing them', () => {
        const committed = JSON.parse(readFileSync(join(import.meta.dir, '../../generated/reference.json'), 'utf8'));

        expect(committed).toEqual(referenceModules());
    });

    test('has what client/ and server/ share on the page of the project alone', () => {
        const pages = referenceModules();
        const shared = ['ExtensionErrorCode', 'Result', 'NodeRef', 'ProjectApi', 'ProjectEvents'];

        for (const name of shared) {
            expect({ name, pages: pages.filter(({ entries }) => entries.some((entry) => entry.name === name)).map(({ module }) => module) }).toEqual({
                name,
                pages: ['project']
            });
        }
    });

    test('keeps the doc above a declaration, joins overloads, names re-exports and ignores brackets in comments and wrapped imports', () => {
        const entries = parseDeclarations(`/*
 * What this file is.
 */
import type { X } from 'x';
import type {
    Y,
    Z
} from 'y';

/** Opens a thing (the first one. */
export function open(id: string): void;
export function open(): void;

export const host: {
    /** Asks (once. */
    ask(question: string): Promise<boolean>;
};

export * from '@adecore/ui';
export * from './project';
/** A settings page. */
export { SettingsRow, type SettingsRowProps } from '@adecore/ui/settings';
export type {
    AgentMode,
    MachineActions
} from './client';
`);

        expect(entries.map(({ name, kind, doc }) => ({ name, kind, doc }))).toEqual([
            { name: 'open', kind: 'function', doc: 'Opens a thing (the first one.' },
            { name: 'host', kind: 'const', doc: null },
            { name: '@adecore/ui', kind: 'export', doc: null },
            { name: '@adecore/ui/settings', kind: 'export', doc: 'A settings page.' },
            { name: '@ruimte/extension/client', kind: 'export', doc: null }
        ]);
        expect(entries[0]?.code).toBe('export function open(id: string): void;\nexport function open(): void;');
    });

    test('lists every slot with what it tells', () => {
        const client = referenceModules().find((module) => module.module === 'client');
        const slots = slotsOf(client?.entries ?? []);

        expect(slots.find((slot) => slot.name === 'nodeMenu')).toEqual({
            name: 'nodeMenu',
            context: '{ node: NodeInfo; nodes: NodeInfo[] }',
            doc: '`nodes` is the selection if the node is in it.'
        });
        expect(slots.length).toBeGreaterThan(30);
    });

    test('joins the lines of a doc comment above a slot', () => {
        const slots = slotsOf(
            parseDeclarations(`export interface SlotContexts {
    /**
     * The menu of an open view,
     * below Copy.
     */
    exportMenu: { target: string };
    projectMenu: {};
}
`)
        );

        expect(slots).toEqual([
            { name: 'exportMenu', context: '{ target: string }', doc: 'The menu of an open view, below Copy.' },
            { name: 'projectMenu', context: '{}', doc: null }
        ]);
    });
});
