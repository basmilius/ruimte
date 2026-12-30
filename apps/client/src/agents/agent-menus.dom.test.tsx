import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import { runtimeModeLabel, useChatPreferences } from '@adecore/agents-react/chat';
import { useProviderAccountsStore } from '@adecore/agents-react/state';
import type { EventMap, ProjectNode } from '@ruimte/contracts';
import { act } from 'react';
import { windowWorkspace } from '@/workspace/window';
import { savedNodes } from '../../testing/canvas-page';
import { clickOn, mount, openSubmenu, pressKey, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { fakeProvider } from '../../testing/fake-provider';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { emptyCanvas } from '../../testing/project-fixtures';

// The endpoint `openFakeWorkspace` puts the machine behind.
const FAKE_MACHINE = 'fake-machine';

const MAIN = emptyCanvas();

type ProviderAccounts = EventMap['accounts.changed'];
type Accounts = ProviderAccounts['accounts'];

// Claude Code's own account is on and one of its others is off.
const ACCOUNTS: Accounts = {
    claude: { kind: 'claude', label: 'Personal' },
    claude_work: { kind: 'claude', label: 'Work', home: '~/.claude-work' },
    claude_old: { kind: 'claude', label: 'Old', home: '~/.claude-old', enabled: false },
    codex: { kind: 'codex' }
};

// Claude Code's own account turned off in Providers and two others on.
const DEFAULT_OFF: Accounts = {
    claude: { kind: 'claude', label: 'Personal', enabled: false },
    claude_work: { kind: 'claude', label: 'Work', home: '~/.claude-work' },
    claude_side: { kind: 'claude', label: 'Side', home: '~/.claude-side' },
    codex: { kind: 'codex' }
};

let machine: FakeMachine;
let workspace: FakeWorkspace | null;
let page: Mounted | null;

/* The window on a machine with these accounts; `accounts.list` answers whatever `answer` hands back, so a test can keep it waiting. */
async function start(answer: () => ProviderAccounts | Promise<ProviderAccounts> = () => ({ accounts: ACCOUNTS, statuses: [] })): Promise<void> {
    machine.answer('accounts.list', answer);
    workspace = await openFakeWorkspace(machine, { views: [MAIN] }, { activeViewId: MAIN.id, views: {} });
    page = mount();
    await page.renderApp();
    await until(() => page!.host.querySelector('[aria-label="Add"]') !== null);
}

async function accountsChange(accounts: Accounts): Promise<void> {
    await act(async () => machine.emit('accounts.changed', { accounts, statuses: [] }));
}

function menuItems(): HTMLElement[] {
    return [...document.querySelectorAll('[role="menu"] [role="menuitem"]')] as HTMLElement[];
}

/* What a row says, without how much of the account is used at its end. */
function labelOf(item: HTMLElement): string {
    return (item.textContent ?? '').replace(/\d+%$/, '').trim();
}

function submenuRows(): HTMLElement[] {
    const menu = [...document.querySelectorAll('[role="menu"]')].at(-1);
    return menu === undefined ? [] : ([...menu.querySelectorAll('[role="menuitem"]')] as HTMLElement[]);
}

function submenuSeparators(): number {
    return [...document.querySelectorAll('[role="menu"]')].at(-1)?.querySelectorAll('[role="separator"]').length ?? 0;
}

function submenuLabels(): string[] {
    return submenuRows().map(labelOf);
}

function menuItem(text: string): HTMLElement | null {
    return submenuRows().find((item) => labelOf(item) === text) ?? menuItems().find((item) => item.textContent?.trim() === text) ?? null;
}

function groupRows(provider: string): string[] {
    const group = [...document.querySelectorAll('[role="menu"] [role="group"]')].find((candidate) => candidate.textContent?.startsWith(provider));
    return group === undefined ? [] : ([...group.querySelectorAll('[role="menuitem"]')] as HTMLElement[]).map(labelOf);
}

type Surface = 'dock' | 'canvas' | 'sidebar';

/* One of the agent submenus, opened from the dock, from a right-click on the canvas or from the sidebar's New view. */
async function openAgentMenu(target: 'Agent (Chat)' | 'Agent (Terminal)', from: Surface = 'dock'): Promise<void> {
    if (from === 'canvas') {
        const surface = page!.host.querySelector('[data-canvas-surface]')!;
        await act(async () => {
            surface.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 400, clientY: 300, button: 2 }));
        });
    } else if (from === 'sidebar') {
        await clickOn(([...page!.host.querySelectorAll('button')] as HTMLElement[]).find((button) => button.textContent?.trim() === 'New view') ?? null);
    } else {
        await clickOn(page!.host.querySelector('[aria-label="Add"]') as HTMLElement);
    }
    await until(() => document.querySelector('[role="menu"]') !== null);
    await openSubmenu(target);
}

/* Picks a row and waits for the node it made to be saved. */
async function pick(label: string, kind: 'chat' | 'terminal'): Promise<ProjectNode | undefined> {
    await clickOn(menuItem(label));
    if (kind === 'chat') {
        await until(() => machine.chatsMade().length > 0);
    }
    await act(async () => windowWorkspace()!.connection.projects.flush());
    await until(() => savedNodes(machine).some((node) => node.kind === kind));
    return savedNodes(machine).find((node) => node.kind === kind);
}

const NOW = 1_800_000_000_000;

function limitsOf(kind: 'claude' | 'codex' | 'antigravity', id: string, windows: Array<[label: string, used: number]>, failed = false) {
    return {
        kind,
        ...(id === kind ? {} : { account: { id, label: id } }),
        plan: null,
        // A row says how old its numbers are once they are, so only a failed read is.
        checkedAt: NOW - (failed ? 15 : 1) * 60_000,
        source: 'probe' as const,
        windows: windows.map(([label, used], index) => ({
            id: String(index),
            kind: index === 0 ? ('session' as const) : ('weekly' as const),
            label,
            used,
            resetsAt: null,
            durationMs: null
        })),
        cost: null,
        unavailable: failed ? { reason: 'failed' as const, message: null } : null
    };
}

/* What a screen reader says after the name of a row. */
function descriptionOf(item: HTMLElement): string {
    const ids = item.getAttribute('aria-describedby')?.split(' ') ?? [];
    return ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
}

function tooltips(): string[] {
    return [...document.querySelectorAll('[role="tooltip"]')].map((tooltip) => tooltip.textContent ?? '');
}

async function hover(item: HTMLElement): Promise<void> {
    await act(async () => {
        item.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true, pointerType: 'mouse' }));
        item.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
        item.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, movementX: 1 }));
    });
}

beforeEach(() => {
    machine = new FakeMachine();
    machine.answer('project.save', ({ baseRev }) => ({ rev: baseRev + 1 }) as never);
    machine.answer('provider.list', () => ({
        providers: [fakeProvider('claude', 'Claude Code'), fakeProvider('codex', 'Codex'), fakeProvider('grok', 'Grok', { installed: false, version: null })]
    }));
    workspace = null;
    page = null;
});

afterEach(async () => {
    await page?.unmount();
    workspace?.close();
    // The next test's window has not heard from the machine yet either.
    useProviderAccountsStore.getState().forget(FAKE_MACHINE);
});

describe('the agent submenu', () => {
    test('a CLI with several accounts offers each one that is on, a CLI with one stays a row, and one not installed is not offered', async () => {
        await start();
        await openAgentMenu('Agent (Chat)');
        await until(() => menuItem('Work') !== null);
        const labels = menuItems().map((item) => item.textContent?.trim());
        expect(labels).toContain('Personal');
        expect(labels).toContain('Codex');
        expect(labels).not.toContain('Old');
        expect(labels).not.toContain('Claude Code');
        expect(labels).not.toContain('Grok');
        const groups = [...document.querySelectorAll('[role="menu"] [role="group"]')].map((group) => group.textContent);
        expect(groups.some((text) => text?.startsWith('Claude Code'))).toBe(true);
    });

    test('lists the frontier labs, the other CLIs and the API providers by name, a line between groups, whatever order the machine sends', async () => {
        machine.answer('provider.list', () => ({
            providers: [
                fakeProvider('nanogpt', 'NanoGPT'),
                fakeProvider('grok', 'Grok'),
                fakeProvider('codex', 'Codex'),
                fakeProvider('anthropic-claude-api', 'Claude API'),
                fakeProvider('antigravity', 'Antigravity'),
                fakeProvider('claude', 'Claude Code')
            ]
        }));
        await start(() => ({ accounts: { claude: { kind: 'claude' }, codex: { kind: 'codex' } }, statuses: [] }));
        await openAgentMenu('Agent (Chat)');
        await until(() => menuItem('Grok') !== null);
        const menu = [...document.querySelectorAll('[role="menu"]')].at(-1)!;
        const rows = [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map((node) =>
            node.getAttribute('role') === 'separator' ? '--' : labelOf(node as HTMLElement)
        );
        expect(rows).toEqual(['Claude Code', 'Codex', '--', 'Antigravity', 'Grok', '--', 'Claude API', 'NanoGPT']);
    });
});

describe('how much of an account is used', () => {
    beforeEach(() => setSystemTime(NOW));
    afterEach(() => setSystemTime());

    const ONE_FAILED = {
        providers: [
            limitsOf('claude', 'claude_work', [
                ['Session', 0.08],
                ['Weekly', 0.71]
            ]),
            limitsOf('claude', 'claude_side', [['Weekly', 0.5]], true),
            limitsOf('codex', 'codex', [['Weekly', 0.17]])
        ]
    };

    test('the machine is asked for it once a submenu is open, and every row ends in it, also that of a CLI with one account', async () => {
        machine.answer('usage.limits', () => ONE_FAILED);
        await start(() => ({ accounts: DEFAULT_OFF, statuses: [] }));
        await clickOn(page!.host.querySelector('[aria-label="Add"]') as HTMLElement);
        await until(() => document.querySelector('[role="menu"]') !== null);
        expect(machine.requests('usage.limits')).toHaveLength(0);

        await openSubmenu('Agent (Chat)');
        await until(() => submenuRows().some((row) => row.textContent?.endsWith('%')));
        expect(submenuRows().map((row) => row.textContent)).toEqual(['Side', 'Work71%', 'Codex17%']);
        expect(machine.requests('usage.limits')).toHaveLength(1);
        expect(await pick('Work', 'chat')).toMatchObject({ provider: 'claude', account: 'claude_work' });
    });

    test('a row shows every window in a tooltip, on hover and under the arrow keys', async () => {
        machine.answer('usage.limits', () => ONE_FAILED);
        await start(() => ({ accounts: DEFAULT_OFF, statuses: [] }));
        await openAgentMenu('Agent (Chat)');
        await until(() => menuItem('Codex')?.textContent === 'Codex17%');

        await hover(menuItem('Work')!);
        await until(() => tooltips().includes('Session8%-Weekly71%-'));

        await act(async () => menuItem('Work')!.focus());
        await pressKey(document.activeElement!, 'ArrowDown');
        await until(() => tooltips().includes('Weekly17%-'));
        expect(document.activeElement).toBe(menuItem('Codex'));

        await act(async () => menuItem('Side')!.focus());
        await until(() => tooltips().some((text) => text.startsWith('Could not check the limits. Last known numbers, 15m ago.')));
    });

    test('Agent (Terminal) says the permission mode once above the rows, whose end is for the use', async () => {
        machine.answer('usage.limits', () => ONE_FAILED);
        await start(() => ({ accounts: DEFAULT_OFF, statuses: [] }));
        await openAgentMenu('Agent (Terminal)');
        await until(() => menuItem('Codex')?.textContent === 'Codex17%');
        expect(submenuRows().map((row) => row.textContent)).toEqual(['Side', 'Work71%', 'Codex17%']);
        const menu = [...document.querySelectorAll('[role="menu"]')].at(-1)!;
        const mode = `Permissions ${runtimeModeLabel(useChatPreferences.getState().terminalRuntimeMode)}`;
        expect(menu.textContent).toStartWith(`${mode}Claude Code`);
        // The row under the focus also has its tooltip in the description.
        expect(submenuRows().every((row) => descriptionOf(row).startsWith(mode))).toBe(true);

        await act(async () => menuItem('Codex')!.focus());
        await until(() => tooltips().includes('Weekly17%-'));
        expect(descriptionOf(menuItem('Codex')!)).toBe(`${mode} Weekly17%-`);
    });
});

describe('a turned-off default account', () => {
    test('Agent (Terminal) lists only the accounts that are on, and a pick starts the terminal on it', async () => {
        await start(() => ({ accounts: DEFAULT_OFF, statuses: [] }));
        await openAgentMenu('Agent (Terminal)');
        await until(() => groupRows('Claude Code').length > 0);
        expect(groupRows('Claude Code')).toEqual(['Side', 'Work']);
        expect(submenuLabels()).not.toContain('Personal');
        // One under the permission mode, and one that sets the group apart from the row of Codex.
        expect(submenuSeparators()).toBe(2);
        expect(await pick('Work', 'terminal')).toMatchObject({ provider: 'claude', account: 'claude_work' });
    });

    for (const from of ['dock', 'canvas', 'sidebar'] as const) {
        test(`picking an account from the ${from} starts the chat on it`, async () => {
            await start(() => ({ accounts: DEFAULT_OFF, statuses: [] }));
            await openAgentMenu('Agent (Chat)', from);
            await until(() => menuItem('Side') !== null);
            expect(groupRows('Claude Code')).toEqual(['Side', 'Work']);
            await clickOn(menuItem('Side'));
            await until(() => machine.chatsMade().length > 0);
            expect(machine.chatsMade()[0]).toMatchObject({ provider: 'claude', account: 'claude_side' });
        });
    }
});

describe('the number of accounts that are on', () => {
    test('with one other account left, the CLI is one row that names it and starts on it', async () => {
        await start(() => ({ accounts: { ...DEFAULT_OFF, claude_side: { ...DEFAULT_OFF.claude_side!, enabled: false } }, statuses: [] }));
        await openAgentMenu('Agent (Chat)');
        await until(() => menuItem('Claude Code (Work)') !== null);
        expect(groupRows('Claude Code')).toEqual([]);
        expect(submenuLabels()).toEqual(['Claude Code (Work)', 'Codex']);
        expect(submenuSeparators()).toBe(0);
        expect(await pick('Claude Code (Work)', 'chat')).toMatchObject({ provider: 'claude', account: 'claude_work' });
    });

    test('with only the default account on, the CLI is one row under its own name that still names the account', async () => {
        await start();
        await openAgentMenu('Agent (Chat)');
        await until(() => menuItem('Codex') !== null);
        expect(await pick('Codex', 'chat')).toMatchObject({ provider: 'codex', account: 'codex' });
    });

    test('with none on, the CLI has no row', async () => {
        const off = Object.fromEntries(
            Object.entries(DEFAULT_OFF).map(([id, account]) => [id, account.kind === 'claude' ? { ...account, enabled: false } : account])
        );
        await start(() => ({ accounts: off, statuses: [] }));
        await openAgentMenu('Agent (Chat)');
        await until(() => menuItem('Codex') !== null);
        expect(submenuLabels()).toEqual(['Codex']);
        expect(submenuSeparators()).toBe(0);
    });

    test('with no CLI left, the menu offers to set up agents', async () => {
        const off = Object.fromEntries(Object.entries(DEFAULT_OFF).map(([id, account]) => [id, { ...account, enabled: false }]));
        await start(() => ({ accounts: off, statuses: [] }));
        await openAgentMenu('Agent (Chat)');
        await until(() => submenuLabels().includes('Set up agents'));
        expect(submenuLabels()).toEqual(['Set up agents']);
    });

    test('a machine that keeps no accounts starts each CLI under its own login', async () => {
        await start(() => ({ accounts: {}, statuses: [] }));
        await openAgentMenu('Agent (Chat)');
        await until(() => menuItem('Codex') !== null);
        expect(submenuLabels()).toEqual(['Claude Code', 'Codex']);
        await clickOn(menuItem('Claude Code'));
        await until(() => machine.chatsMade().length > 0);
        expect(machine.chatsMade()[0]?.account).toBeUndefined();
    });
});

describe('while the accounts load', () => {
    test('the menu says it is connecting and offers no start until they are in', async () => {
        let answer: (accounts: ProviderAccounts) => void = () => {};
        await start(() => new Promise((resolve) => (answer = resolve)));
        await openAgentMenu('Agent (Chat)');
        await until(() => submenuLabels().includes('Connecting…'));
        expect(submenuLabels()).toEqual(['Connecting…']);
        expect(submenuRows()[0]?.getAttribute('aria-disabled')).toBe('true');

        await act(async () => answer({ accounts: DEFAULT_OFF, statuses: [] }));
        await until(() => groupRows('Claude Code').length > 0);
        expect(groupRows('Claude Code')).toEqual(['Side', 'Work']);
        expect(submenuLabels()).not.toContain('Connecting…');
    });
});

describe('turning an account off while the menu is open', () => {
    test('the rows follow', async () => {
        await start(() => ({ accounts: DEFAULT_OFF, statuses: [] }));
        await openAgentMenu('Agent (Chat)');
        await until(() => groupRows('Claude Code').length === 2);

        await accountsChange({ ...DEFAULT_OFF, claude_side: { ...DEFAULT_OFF.claude_side!, enabled: false } });
        await until(() => menuItem('Claude Code (Work)') !== null);
        expect(groupRows('Claude Code')).toEqual([]);

        await accountsChange({ ...DEFAULT_OFF, claude: { ...DEFAULT_OFF.claude!, enabled: true } });
        await until(() => groupRows('Claude Code').length === 3);
        expect(groupRows('Claude Code')).toEqual(['Personal', 'Side', 'Work']);
    });
});

describe("a project's accounts", () => {
    test('the menu leaves out what the project turned off, tags its default, and a pick starts on it', async () => {
        machine.answer('accounts.list', () => ({ accounts: { ...DEFAULT_OFF, claude: { kind: 'claude', label: 'Personal' } }, statuses: [] }));
        workspace = await openFakeWorkspace(
            machine,
            { views: [MAIN], accounts: { claude: { default: 'claude_work', off: ['claude_side'] } } },
            { activeViewId: MAIN.id, views: {} }
        );
        page = mount();
        await page.renderApp();
        await openAgentMenu('Agent (Chat)');
        await until(() => groupRows('Claude Code').length > 0);

        expect(groupRows('Claude Code')).toEqual(['Personal', 'WorkProject default']);
        expect(await pick('WorkProject default', 'chat')).toMatchObject({ provider: 'claude', account: 'claude_work' });
    });
});
