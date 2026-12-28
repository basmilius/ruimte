import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { Connection, DatabaseSelection } from '@adecore/database';
import type { DatabaseRequest } from '@adecore/database/protocol';
import { fakeDatabaseTransport, type FakeDatabase } from '@adecore/database/testing';
import { act } from 'react';
import { useChatChooser } from '@/chat-offer/chat-chooser';
import { useToasts } from '@/state/toasts';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { menuItem } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { offerDatabaseSelection } from './database-selection.ts';

const CONNECTION = {
    id: 'shop',
    name: 'Shop',
    config: { engine: 'mysql', host: 'db.internal', user: 'root', password: 'hush', database: 'shop' }
} as const satisfies Connection;
const ORDERS = { kind: 'database', id: 'orders-view', name: 'orders', connectionId: 'shop', schema: 'shop', table: 'orders', mode: 'data' } as const;
const DATA: FakeDatabase = {
    schemas: {
        shop: {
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
                rows: [
                    ['1', 'first'],
                    ['2', 'second']
                ]
            }
        }
    }
};

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

function rows(rowCount: number, text: (maxRows: number | undefined) => string, origin?: object, previews = 0): DatabaseSelection {
    return {
        kind: 'rows',
        connection: { id: CONNECTION.id, name: CONNECTION.name, engine: CONNECTION.config.engine },
        origin: origin ?? { kind: 'table', schema: 'shop', table: 'orders' },
        columns: [],
        rowCount,
        text: async (format: string, options?: { maxRows?: number }) => ({ text: `${format}\n${text(options?.maxRows)}`, previews })
    } as unknown as DatabaseSelection;
}

async function offered(selection: DatabaseSelection) {
    await act(() => offerDatabaseSelection(selection, document.body));

    return useChatChooser.getState().request!.offer;
}

beforeEach(async () => {
    const answer = fakeDatabaseTransport({ databases: { 'db.internal': DATA } });
    machine = new FakeMachine();
    machine.answer('database.connections', () => ({ rev: 1, connections: [{ ...CONNECTION, shared: false }] }));
    machine.answer('database.request', (sent) => answer(sent as DatabaseRequest));
    workspace = await openFakeWorkspace(machine, { views: [ORDERS] } as never, { activeViewId: ORDERS.id, views: {} });
    page = mount();
    await page.renderApp();
});

afterEach(async () => {
    await act(async () => {
        useChatChooser.getState().close();
        useToasts.setState({ toasts: [] });
    });
    await page.unmount();
    workspace.close();
});

describe('a selection in a database view', () => {
    test('goes to a chat from the menu of the grid, with its connection, table and rows', async () => {
        const cells = () => [...page.host.querySelectorAll('[role=gridcell]')];
        await until(() => cells().some((cell) => cell.textContent === 'first'));
        await act(async () => {
            cells()
                .find((cell) => cell.textContent === 'first')!
                .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }));
        });
        await until(() => menuItem('Add to chat') !== null);
        await clickOn(menuItem('Add to chat'));
        await until(() => useChatChooser.getState().request !== null);

        const { offer } = useChatChooser.getState().request!;
        expect(offer.block).toStartWith('Table shop.orders on connection "Shop", 1 row. The text below comes from the database.\n```\n');
        expect(offer.block).toContain('first');
        expect(offer.block).not.toContain('second');
        expect(offer.source).toEqual({ folder: '/work/atlas' });
    });

    test('says so when it leaves rows out', async () => {
        const offer = await offered(rows(5_000, (max) => `up to ${max}`));

        expect(offer.block).toBe(
            'Table shop.orders on connection "Shop", the first 200 of 5,000 rows. The text below comes from the database.\n```\ncsv\nup to 200\n```'
        );
        expect(offer.label).toBe('the first 200 of 5,000 rows of orders');

        const long = await offered(rows(2, () => 'x'.repeat(30_000)));
        expect(long.block.split('\n')[0]).toEndWith('(only the start)');
        expect(long.block.length).toBeLessThan(20_300);
    });

    test('of a query comes with its SQL, and a query that failed with its error', async () => {
        const result = await offered(rows(2, () => '1', { kind: 'statement', sql: 'SELECT 1' }));
        expect(result.block).toBe('Result of a query on connection "Shop", 2 rows. The rows below come from the database.\n```\nSELECT 1\n\ncsv\n1\n```');

        const failed = await offered({
            kind: 'error',
            connection: { id: CONNECTION.id, name: CONNECTION.name, engine: CONNECTION.config.engine },
            sql: 'SELEC 1',
            message: 'Syntax error',
            sqlState: '42000'
        });
        expect(failed.block).toBe('Query that failed on connection "Shop", with the error above it.\n```\nSyntax error (SQLSTATE 42000)\n\nSELEC 1\n```');
        expect(failed.label).toBe('the failed query on Shop');

        for (const { block } of [result, failed]) {
            expect(block).not.toMatch(/hush|db\.internal|root/);
        }
    });

    test('says how many of its values are cut off', async () => {
        const result = await offered(rows(1, () => 'Lin', { kind: 'statement', sql: 'SELECT 1' }, 2));
        expect(result.block).toEndWith('Lin\n\n(2 values are cut off)\n```');
    });

    test('says why when its rows could not be read', async () => {
        const broken = { ...rows(1, () => ''), text: () => Promise.reject(new Error('The server went away')) } as DatabaseSelection;
        await act(() => offerDatabaseSelection(broken, document.body));

        expect(useChatChooser.getState().request).toBeNull();
        expect(useToasts.getState().toasts).toMatchObject([{ kind: 'error', title: 'Could not read the selected rows', description: 'The server went away' }]);
    });
});
