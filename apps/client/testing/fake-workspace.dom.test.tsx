import { afterEach, expect, test } from 'bun:test';
import { useProviderAccountsStore } from '@adecore/agents-react/state';
import { writeClientLocal } from '@/clients/project/client-local';
import { useDocument } from '@/state/document';
import { until } from './dom';
import { FakeMachine } from './fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from './fake-workspace';

const VIEWS = [
    { kind: 'canvas', id: 'first', name: 'First', nodes: [], texts: [], edges: [], layouts: [] },
    { kind: 'canvas', id: 'second', name: 'Second', nodes: [], texts: [], edges: [], layouts: [] }
];

let workspace: FakeWorkspace | null = null;

afterEach(() => {
    workspace?.close();
    workspace = null;
});

test('a fixture opens on what it asks for, whatever an earlier test left in this page', async () => {
    writeClientLocal(localStorage, 'fake-machine', 'project-atlas', { activeViewId: 'first', views: {} });
    workspace = await openFakeWorkspace(new FakeMachine(), { views: VIEWS } as never, { activeViewId: 'second', views: {} });
    expect(useDocument.getState().activeViewId).toBe('second');
});

test('a closed fixture leaves no accounts of its machine behind', async () => {
    const machine = new FakeMachine();
    machine.answer('accounts.list', () => ({ accounts: { claude: { kind: 'claude', label: 'Personal' } }, statuses: [] }));
    workspace = await openFakeWorkspace(machine, { views: VIEWS } as never, { activeViewId: 'first', views: {} });
    await until(() => useProviderAccountsStore.getState().byScope['fake-machine']?.accounts?.accounts.claude !== undefined);

    workspace.close();
    expect(useProviderAccountsStore.getState().byScope['fake-machine']).toBeUndefined();
});
