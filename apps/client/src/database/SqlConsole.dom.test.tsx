import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { typeInto } from '@adecore/editor/testing';
import { act } from 'react';
import { useFiles } from '@/state/files';
import { MOD, mount, pressKey, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const CONSOLE = '/work/atlas/.ruimte/private/consoles/local-db/console.sql';
const VIEW = { kind: 'file', id: 'console-view', name: 'console.sql', path: '.ruimte/private/consoles/local-db/console.sql' };
const CONNECTION = { id: 'local-db', name: 'Local', config: { engine: 'sqlite', path: '/work/atlas/local.sqlite' }, shared: false } as const;

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

function input(): HTMLTextAreaElement | null {
    return page.host.querySelector('textarea');
}

beforeEach(async () => {
    machine = new FakeMachine();
    machine.answer('fs.read', () => ({ kind: 'text', text: '', encoding: 'utf-8', size: 0, mtime: 1, language: 'sql' }) as never);
    machine.answer('fs.write', ({ text }) => ({ size: text.length, mtime: 2 }));
    machine.answer('database.connections', () => ({ rev: 1, connections: [CONNECTION] }));
    machine.answer('database.request', (request) => ({
        id: (request as { id: string }).id,
        ok: true,
        result: { sessionId: 's1', results: [], inTransaction: false }
    }));
    workspace = await openFakeWorkspace(machine, { views: [VIEW] } as never, { activeViewId: VIEW.id, views: {} });
    page = mount();
});

afterEach(async () => {
    await page.unmount();
    workspace.close();
});

describe('the database console', () => {
    test('saving writes what was typed to its file', async () => {
        await page.renderApp();
        await until(() => input() !== null);
        await act(async () => {
            typeInto(window, input()!, 'select 1;');
        });
        expect(machine.requests('fs.write')).toEqual([]);
        await pressKey(input()!, 's', MOD);
        // At once, and not after the pause the autosave waits for.
        expect(machine.requests('fs.write')).toEqual([{ path: CONSOLE, text: 'select 1;\n', expectedMtime: 1 }]);
    });

    test('runs what a change from outside left in its file', async () => {
        await page.renderApp();
        await act(async () => {
            useFiles.getState().open(CONSOLE, 10);
            useFiles.getState().setConsole(CONSOLE, { connectionId: CONNECTION.id });
        });
        const runAll = () => [...page.host.querySelectorAll('button')].find((button) => button.textContent === 'Run all');
        await until(() => input() !== null && runAll() !== undefined);
        expect(runAll()!.disabled).toBe(true);

        machine.answer('fs.read', () => ({ kind: 'text', text: 'select 2;\n', encoding: 'utf-8', size: 10, mtime: 3, language: 'sql' }) as never);
        await act(async () => machine.emit('fs.changed', { root: '/work/atlas', paths: [CONSOLE.slice(0, CONSOLE.lastIndexOf('/'))] }));
        await until(() => !runAll()!.disabled);
        await act(async () => runAll()!.click());
        await until(() => JSON.stringify(machine.requests('database.request')).includes('select 2;'));
    });
});
