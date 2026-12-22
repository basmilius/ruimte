import { describe, expect, test } from 'bun:test';
import { EXTENSION_ACTIONS } from '@ruimte/contracts';
import { EXTENSION_API_INVENTORY } from '@ruimte/contracts/extension-inventory';
import { ACTION_DEFINITIONS, ACTION_NAMES } from './catalog.ts';
import { EXTENSION_WEIGHING } from './extension-weighing.ts';
import { isPersonOnlyAction } from './person-only.ts';

// How many actions still wait for their call. A package that opens one lowers it; at zero the state itself goes.
const PLANNED = 61;

const ENTRIES = Object.entries(EXTENSION_WEIGHING);

/* The permission of a call or hook on every side that has it, null for none; empty for one the API does not have. */
function permissionsOf(call: string): (string | null)[] {
    return Object.entries(EXTENSION_API_INVENTORY as Record<string, { permission?: string }>)
        .filter(([row]) => {
            const [, kind = '', ...name] = row.split('/');

            return ['call', 'hook', 'provider'].includes(kind) && name.join('/') === call;
        })
        .map(([, { permission }]) => permission ?? null);
}

describe('what an extension gets of each action', () => {
    test('is said for every action of the catalog and for nothing else', () => {
        expect(Object.keys(EXTENSION_WEIGHING).toSorted()).toEqual([...ACTION_NAMES].toSorted());
    });

    test('names a call the API has, behind the permission it takes there', () => {
        const wrong = ENTRIES.filter(([, entry]) => {
            if (entry.state === 'open') {
                const permissions = permissionsOf(entry.call);

                return permissions.length === 0 || permissions.some((permission) => permission !== entry.permission);
            }

            return entry.state === 'covered' && permissionsOf(entry.call).length === 0;
        });

        expect(wrong).toEqual([]);
    });

    test('keeps what only a person does closed', () => {
        expect(ENTRIES.filter(([name, { state }]) => isPersonOnlyAction(name) && state !== 'closed')).toEqual([]);
    });

    test('opens every action that takes the extension actor, and gives its permission', () => {
        const taken = ACTION_NAMES.filter((name) => (ACTION_DEFINITIONS[name].actors as readonly string[]).includes('extension'));
        const permissions = Object.keys(EXTENSION_ACTIONS).map((name) => {
            const entry = EXTENSION_WEIGHING[name as keyof typeof EXTENSION_ACTIONS];

            return [name, entry.state === 'open' ? entry.permission : entry.state];
        });

        expect(taken.filter((name) => !['open', 'covered'].includes(EXTENSION_WEIGHING[name].state))).toEqual([]);
        expect(Object.fromEntries(permissions)).toEqual(EXTENSION_ACTIONS);
    });

    test('says in one sentence why an action stays closed', () => {
        expect(ENTRIES.filter(([, entry]) => entry.state === 'closed' && !/^[A-Z`].{20,}\.$/.test(entry.why))).toEqual([]);
    });

    test('counts what waits for a call that is not built yet', () => {
        const waiting = ENTRIES.flatMap(([name, entry]) => (entry.state === 'planned' ? [`${name}: ${entry.call}`] : []));

        expect(ENTRIES.filter(([, entry]) => entry.state === 'planned' && permissionsOf(entry.call).length > 0)).toEqual([]);
        expect({ left: waiting.length, waiting }).toEqual({ left: PLANNED, waiting: expect.any(Array) });
    });
});
