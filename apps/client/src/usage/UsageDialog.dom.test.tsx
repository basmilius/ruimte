import { afterEach, beforeEach, expect, test } from 'bun:test';
import { useUsageStore } from '@adecore/agents-react/state';
import type { UsageProject, UsageSummaryResult, UsageTotals } from '@ruimte/contracts';
import { act } from 'react';
import { LOCAL_ENDPOINT_ID } from '@/state/endpoints';
import { useProjectList } from '@/state/project-list';
import { usageDialog } from '@/usage/dialog';
import { UsageDialog } from '@/usage/UsageDialog';
import { chatScopeOf } from '@/workspace/chat-scope';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { installDesktop, menuItem, removeDesktop } from '../../testing/dom-helpers';
import { connectFakeMachine, FakeMachine } from '../../testing/fake-machine';
import { projectSummary } from '../../testing/project-fixtures';

const TOTALS: UsageTotals = { calls: 1, input: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, output: 1_000, reasoning: 0 };

function project(name: string, projectId: string | null): UsageProject {
    return { folder: `/work/${name}`, name, projectId, totals: TOTALS, costUsd: 10, byProvider: { claude: { costUsd: 10, tokens: 1_000 } } };
}

let machine: FakeMachine;
let release: () => void;
let page: Mounted;
let windows: unknown[];

async function openMenuOf(name: string): Promise<string[]> {
    const dots = () => document.querySelector(`[aria-label="Actions for ${name}"]`);
    await until(() => dots() !== null);
    await clickOn(dots());
    await until(() => document.querySelector('[role="menuitem"]') !== null);

    return [...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent!.trim());
}

beforeEach(async () => {
    machine = new FakeMachine();
    machine.answer('usage.summary', (asked): UsageSummaryResult => ({
        ...asked,
        buckets: [{ slot: asked.from, provider: 'claude', model: 'claude-opus-5-6', totals: TOTALS, costUsd: 20, cacheSavingsUsd: 0, sessions: 2 }],
        models: [{ provider: 'claude', model: 'claude-opus-5-6', totals: TOTALS, costUsd: 20, priceBasis: 'exact', pricedAs: null }],
        projects: [project('garden', 'project-garden'), project('notes', null), project('Chats', 'project-chats')],
        sessions: 2,
        scan: { at: 0, files: 1, changedFiles: 0, durationMs: 0, running: false, failed: false },
        pricing: { source: 'snapshot', fetchedAt: null, models: 1 },
        rate: null,
        roots: [{ provider: 'claude', path: '/', status: 'ok', message: null }],
        accounts: []
    }));
    release = connectFakeMachine(machine);
    windows = [];
    installDesktop({ openWindow: (key) => void windows.push(key) });
    page = mount();
    await page.render(<UsageDialog />);
    await act(async () => usageDialog.set(true));
});

afterEach(async () => {
    await act(async () => usageDialog.set(false));
    await page.unmount();
    release();
    removeDesktop();
    useUsageStore.getState().forget(chatScopeOf(LOCAL_ENDPOINT_ID).id);
});

test('a project opens in a window of its own or shows its folder on the machine it is on', async () => {
    const items = await openMenuOf('garden');
    expect(items.slice(0, 2)).toEqual(['Open project', 'Open in new window']);
    expect(items[2]).toStartWith('Reveal in ');
    expect(items[3]).toBe('Copy path');

    await clickOn(menuItem('Reveal in'));
    await until(() => machine.requests('fs.reveal').length > 0);
    expect(machine.requests('fs.reveal')[0]).toMatchObject({ path: '/work/garden' });

    await openMenuOf('garden');
    await clickOn(menuItem('Open in new window'));
    expect(windows).toHaveLength(1);
    expect(String(windows[0])).toContain('project-garden');
});

test('a folder that is no project offers no project to open', async () => {
    const items = await openMenuOf('notes');
    expect(items[0]).toStartWith('Reveal in ');
    expect(items.some((item) => item.startsWith('Open'))).toBe(false);
});

test('the Chats project wears its own icon and opens, but shows no folder', async () => {
    const chats = { ...projectSummary('project-chats', 'Chats', '/work/Chats'), icon: { kind: 'lucide' as const, value: 'messages-square' }, scratch: true };
    await act(async () => useProjectList.getState().setProjects(LOCAL_ENDPOINT_ID, [chats]));
    const items = await openMenuOf('Chats');
    expect(items).toEqual(['Open project', 'Open in new window']);
    await until(() => document.querySelector('.lucide-messages-square') !== null);
});
