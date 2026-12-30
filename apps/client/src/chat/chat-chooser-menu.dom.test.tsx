import { afterEach, beforeEach, expect, test } from 'bun:test';
import { act } from 'react';
import { useChatChooser } from '@/chat-offer/chat-chooser';
import { mount, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { fakeProvider } from '../../testing/fake-provider';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const CHAT = { kind: 'chat', id: 'chat-1', name: 'Planner', node: { provider: 'codex' } } as const;

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

async function openChooser(): Promise<HTMLElement> {
    workspace = await openFakeWorkspace(machine, { views: [CHAT] } as never, { activeViewId: null, views: {} });
    page = mount();
    await page.renderApp();
    await act(async () => {
        useChatChooser.getState().open({ block: 'text', label: 'text', source: { folder: '/work/atlas' } }, { x: 0, y: 0 });
    });
    const row = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent?.includes('Planner'));
    await until(() => row() !== undefined);

    return row()!;
}

beforeEach(() => {
    machine = new FakeMachine();
});

afterEach(async () => {
    await act(async () => useChatChooser.getState().close());
    await page.unmount();
    workspace.close();
});

test('a chat says which agent it is by its mark while the machine lists no name for it', async () => {
    machine.answer('provider.list', () => ({ providers: [fakeProvider('claude', 'Claude Code')] }));
    const row = await openChooser();

    expect(row.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe('Codex');
});

test('a chat says which agent it is once, where its name stands in the row', async () => {
    machine.answer('provider.list', () => ({ providers: [fakeProvider('codex', 'Codex')] }));
    const row = await openChooser();
    await until(() => row.textContent === 'PlannerCodex');

    expect(row.querySelector('[role="img"]')).toBeNull();
});
