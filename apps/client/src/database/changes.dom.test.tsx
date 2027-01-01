import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { DatabaseRequest } from '@adecore/database/protocol';
import { fakeDatabaseTransport, type FakeDatabase } from '@adecore/database/testing';
import type { DatabaseChangedEvent } from '@ruimte/contracts';
import { act } from 'react';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText, everything } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const FILE = '/work/atlas/data/shop.sqlite';
const CONNECTION = { id: 'shop', name: 'Shop', config: { engine: 'sqlite', path: FILE }, shared: false } as const;
const ORDERS = { kind: 'database', id: 'orders-view', name: 'orders', connectionId: 'shop', schema: 'main', table: 'orders', mode: 'data' } as const;
const CHAT = { kind: 'chat', id: 'chat-1', name: 'Planner', node: {} };
const NAMESAKE = { ...CHAT, id: 'chat-2' };
const WRITTEN: DatabaseChangedEvent = {
    projectId: 'project-atlas',
    connectionId: 'shop',
    structure: false,
    schema: 'main',
    table: 'orders',
    own: false,
    statement: true
};

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
/* The note of the one row, as the database has it now. */
let note: string;
/* What the file answers for how often another connection wrote to it. */
let version: number;

function rowReads(): number {
    return machine.requests('database.request').filter((request) => (request as DatabaseRequest).method === 'rows').length;
}

function versionReads(): number {
    return machine.requests('database.request').filter((request) => (request as DatabaseRequest).method === 'page').length;
}

async function announce(change: Partial<DatabaseChangedEvent>): Promise<void> {
    const before = versionReads();
    await act(async () => machine.emit('database.changed', { ...WRITTEN, ...change }));
    await until(() => versionReads() > before);
}

async function touch(name: string): Promise<void> {
    const before = versionReads();
    await act(async () => machine.emit('fs.changed', { root: '/work/atlas', paths: ['/work/atlas/data'], changedPaths: [`/work/atlas/data/${name}`] }));
    await until(() => versionReads() > before);
}

beforeEach(async () => {
    version = 1;
    note = 'first note';
    const data: FakeDatabase = {
        schemas: {
            main: {
                orders: {
                    columns: ['id', 'note'].map((name) => ({
                        name,
                        type: 'TEXT',
                        kind: 'text' as const,
                        nullable: false,
                        defaultValue: null,
                        autoIncrement: false,
                        generated: false,
                        comment: null
                    })),
                    primaryKey: ['id'],
                    rows: [['1', note]]
                }
            }
        }
    };
    const answer = fakeDatabaseTransport({ databases: { [FILE]: data } });
    machine = new FakeMachine();
    machine.answer('database.connections', () => ({ rev: 1, connections: [CONNECTION] }));
    machine.answer('database.request', async (sent) => {
        const request = sent as DatabaseRequest;

        return request.method === 'page'
            ? { id: request.id, ok: true, result: { columns: [], rows: [[version]], hasMore: false, elapsedMs: 0 } }
            : JSON.parse(JSON.stringify(await answer(request)).replace('first note', note));
    });
    workspace = await openFakeWorkspace(machine, { views: [ORDERS, CHAT, NAMESAKE] } as never, { activeViewId: ORDERS.id, views: {} });
    page = mount();
    await page.renderApp();
    await until(() => everything().includes('first note') && versionReads() === 1);
});

afterEach(async () => {
    await page.unmount();
    workspace.close();
});

describe('an open table', () => {
    test('names the agent that changed its rows, keeps what it shows and reads again on Reload', async () => {
        const reads = rowReads();
        note = 'second note';
        // SQL may write the name in another case than the database has it.
        await announce({ agent: 'chat-1', table: 'ORDERS' });

        expect(everything()).toContain('Planner changed rows here.');
        expect(everything()).toContain('first note');
        expect(rowReads()).toBe(reads);

        await clickOn(buttonWithText('Reload'));
        await until(() => everything().includes('second note'));
        expect(everything()).not.toContain('changed rows here');
    });

    test('names nobody once two agents of the same name changed its rows', async () => {
        await announce({ agent: 'chat-1' });
        expect(everything()).toContain('Planner changed rows here.');

        await announce({ agent: 'chat-2' });
        expect(everything()).toContain('The table changed. Reload to see it.');
    });

    test('says nothing about another table, another connection or edits it submitted itself', async () => {
        await announce({ table: 'customers' });
        await act(async () => machine.emit('database.changed', { ...WRITTEN, connectionId: 'other' }));
        await announce({ own: true, statement: false });
        expect(buttonWithText('Reload')).toBeNull();

        // A console in this window did change it.
        await announce({ own: true });
        expect(everything()).toContain('The table changed. Reload to see it.');
    });

    test('reads again by itself when its structure changed', async () => {
        const reads = rowReads();
        note = 'after the migration';
        await announce({ structure: true, table: undefined });
        await until(() => everything().includes('after the migration'));
        expect(rowReads()).toBeGreaterThan(reads);
    });

    test('hears a write to its file from outside, and not a file that was only opened or a write it heard of', async () => {
        expect(machine.requests('fs.watch')).toContainEqual({ path: '/work/atlas/data' });

        await touch('shop.sqlite-wal');
        expect(buttonWithText('Reload')).toBeNull();

        version = 2;
        await announce({ table: 'customers' });
        await touch('shop.sqlite');
        expect(buttonWithText('Reload')).toBeNull();

        version = 3;
        await touch('shop.sqlite');
        await until(() => buttonWithText('Reload') !== null);
        expect(everything()).toContain('The table changed. Reload to see it.');
    });

    test('opens the chat of the agent from its name', async () => {
        await announce({ agent: 'chat-1' });
        const name = [...page.host.querySelectorAll('button')].find((found) => found.parentElement?.textContent?.startsWith('Planner changed rows here.'));
        await clickOn(name ?? null);
        await until(() => machine.requests('chat.attach').length > 0);
    });
});
