import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { EventMap, ProjectAccounts, ProjectView } from '@ruimte/contracts';
import { act } from 'react';
import { TransportError } from '@/transport-api/transport';
import { newWorktreeChatDialog } from '@/worktrees/dialogs';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText, dialog } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { fakeProvider } from '../../testing/fake-provider';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

type Accounts = EventMap['accounts.changed']['accounts'];

const LEAD: ProjectView = { kind: 'chat', id: 'lead', name: 'Lead', node: { provider: 'claude' } };
const CHATS = { chat: true, terminal: true } as never;

const PROVIDERS = [
    fakeProvider('claude', 'Claude Code', {
        models: [{ slug: 'opus', name: 'Opus', legacy: false, isDefault: true, options: [] }],
        defaultModel: 'opus',
        capabilities: CHATS
    }),
    fakeProvider('codex', 'Codex', {
        models: [{ slug: 'gpt', name: 'GPT', legacy: false, isDefault: true, options: [] }],
        defaultModel: 'gpt',
        capabilities: CHATS
    })
];

const TWO: Accounts = {
    claude: { kind: 'claude', label: 'Personal' },
    claude_work: { kind: 'claude', label: 'Work', home: '~/.claude-work' }
};

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

function accountSelect(): HTMLElement | null {
    return dialog()?.querySelector('[aria-label="Claude Code account"]') ?? null;
}

async function openDialog(accounts: Accounts, rule?: ProjectAccounts, ready = true): Promise<void> {
    machine.answer('accounts.list', () => ({ accounts, statuses: [] }));
    workspace = await openFakeWorkspace(machine, { views: [LEAD], ...(rule === undefined ? {} : { accounts: rule }) }, { activeViewId: LEAD.id, views: {} });
    page = mount();
    await page.renderApp();
    await act(async () => newWorktreeChatDialog.set(true));
    await until(() => dialog() !== null && buttonWithText('Start', dialog()!)?.disabled === !ready);
}

async function start(): Promise<void> {
    await clickOn(buttonWithText('Start', dialog()!));
    await until(() => machine.requests('chat.create').some((request) => request.cwd === '/work/atlas-try'));
}

function created() {
    return machine.requests('chat.create').find((request) => request.cwd === '/work/atlas-try')!;
}

beforeEach(() => {
    localStorage.clear();
    machine = new FakeMachine();
    machine.answer('provider.list', () => ({ providers: PROVIDERS }));
    machine.answer('git.refs', () => ({ refs: [], current: 'main', stashes: [] }));
    machine.answer('git.ref-commit', () => ({ commit: 'abcdef1234', subject: 'Start' }));
    machine.answer('git.worktree-add', ({ branch }) => ({ worktree: { path: '/work/atlas-try', branch }, created: true }) as never);
    machine.answer('project.save', ({ baseRev }) => ({ rev: baseRev + 1 }) as never);
    machine.answer('chat.attach', () => {
        throw new TransportError('chat-not-found', 'No such chat');
    });
});

afterEach(async () => {
    await act(async () => newWorktreeChatDialog.set(false));
    await page.unmount();
    workspace.close();
});

describe('the base of a new chat in a worktree', () => {
    test('that names nothing in the repository says so', async () => {
        machine.answer('git.ref-commit', () => {
            throw new TransportError('ref-not-found', 'main is not a branch, tag or commit of this repository.');
        });
        await openDialog(TWO, undefined, false);

        await until(() => dialog()?.textContent?.includes('This repository has no such branch, tag or commit.') === true);
    });

    test('that could not be looked up shows why, not that it does not exist', async () => {
        machine.answer('git.ref-commit', () => {
            throw new TransportError('timeout', 'The machine did not answer in time.');
        });
        await openDialog(TWO, undefined, false);

        await until(() => dialog()?.textContent?.includes('The machine did not answer in time.') === true);
        expect(dialog()?.textContent).not.toContain('This repository has no such branch');
        expect(buttonWithText('Start', dialog()!)?.disabled).toBe(true);
    });
});

describe('the account of a new chat in a worktree', () => {
    test('is offered with its color, and the one a person picks starts the chat', async () => {
        await openDialog(TWO);
        await until(() => accountSelect() !== null);
        expect(accountSelect()!.textContent).toContain('Default');

        await clickOn(accountSelect());
        await until(() => document.querySelectorAll('[role="option"]').length === 3);
        await clickOn([...document.querySelectorAll('[role="option"]')].find((option) => option.textContent?.includes('Work')) ?? null);
        await until(() => accountSelect()?.textContent?.includes('Work') === true);
        await start();

        expect(created()).toMatchObject({ provider: 'claude', account: 'claude_work' });
    });

    test('left alone is not named, so the machine decides it', async () => {
        await openDialog(TWO);
        await until(() => accountSelect() !== null);
        await start();

        expect(created().account).toBeUndefined();
    });

    test('picked for one CLI does not go along to another', async () => {
        await openDialog(TWO);
        await until(() => accountSelect() !== null);
        await clickOn(accountSelect());
        await until(() => document.querySelectorAll('[role="option"]').length === 3);
        await clickOn([...document.querySelectorAll('[role="option"]')].find((option) => option.textContent?.includes('Work')) ?? null);
        await until(() => accountSelect()?.textContent?.includes('Work') === true);

        await clickOn([...dialog()!.querySelectorAll('button')].find((each) => each.textContent?.includes('Opus')) ?? null);
        await until(() => [...document.querySelectorAll('[role="option"]')].some((option) => option.textContent?.includes('GPT')));
        await clickOn([...document.querySelectorAll('[role="option"]')].find((option) => option.textContent?.includes('GPT')) ?? null);
        await until(() => accountSelect() === null);
        await start();

        expect(created().provider).toBe('codex');
        expect(created().account).toBeUndefined();
    });

    test('is no choice with one account that is on, or one the project uses', async () => {
        await openDialog({ ...TWO, claude_work: { ...TWO.claude_work!, enabled: false } });
        expect(accountSelect()).toBeNull();
        await act(async () => newWorktreeChatDialog.set(false));
        await page.unmount();
        workspace.close();

        await openDialog(TWO, { claude: { off: ['claude_work'] } });
        expect(accountSelect()).toBeNull();
    });
});
