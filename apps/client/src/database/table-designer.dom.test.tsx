import { afterEach, beforeEach, expect, test } from 'bun:test';
import { fakeDatabaseTransport } from '@adecore/database/testing';
import { act } from 'react';
import { useFiles, type DatabaseTab } from '@/state/files';
import { mount, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const PATH = '/work/atlas/shop.sqlite';
const CONNECTION = { id: 'shop', name: 'Shop', config: { engine: 'sqlite', path: PATH }, shared: false } as const;
const DATABASE = {
    schemas: {
        main: {
            orders: {
                columns: [
                    { name: 'id', type: 'INTEGER', kind: 'integer', nullable: false, defaultValue: null, autoIncrement: true, generated: false, comment: null }
                ],
                primaryKey: ['id'],
                rows: []
            }
        }
    }
} as const;

let workspace: FakeWorkspace;
let page: Mounted;

beforeEach(async () => {
    const machine = new FakeMachine();
    const answer = fakeDatabaseTransport({ databases: { [PATH]: DATABASE } });
    machine.answer('database.connections', () => ({ rev: 1, connections: [CONNECTION] }));
    machine.answer('database.request', (request) => answer(request as never) as never);
    workspace = await openFakeWorkspace(machine, { views: [] }, { activeViewId: null, views: {} });
    page = mount();
});

afterEach(async () => {
    await page.unmount();
    workspace.close();
});

function button(label: string): HTMLButtonElement | undefined {
    return [...document.querySelectorAll('button')].find((entry) => entry.textContent === label);
}

for (const [table, question] of [
    ['orders', 'Discard changes to orders?'],
    [undefined, 'Discard this new table?']
] as const) {
    test(`closing the designer of ${table ?? 'a new table'} asks before its changes go`, async () => {
        const tab: DatabaseTab = { key: 'database:designer', kind: 'designer', pinned: false, connectionId: CONNECTION.id, schema: 'main', table };
        await page.renderApp();
        await act(async () => useFiles.getState().show({ tabs: [tab], active: tab.key }, 5));
        await until(() => button('Add column') !== undefined);

        await act(async () => button('Add column')!.click());
        await act(async () => useFiles.getState().close(tab.key));

        await until(() => document.body.textContent!.includes(question));
        expect(button('Add column')).toBeDefined();

        await act(async () => button('Discard and close')!.click());
        await until(() => button('Add column') === undefined);
    });
}
