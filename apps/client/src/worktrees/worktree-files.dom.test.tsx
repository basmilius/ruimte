import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { ProjectView, UncopiedFile, WorktreeFilesResult } from '@ruimte/contracts';
import { act } from 'react';
import { projectSettingsAsk } from '@/project/dialogs';
import { TransportError } from '@/transport-api/transport';
import { newWorktreeChatDialog } from '@/worktrees/dialogs';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText, dialog, tabNamed } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { fakeProvider } from '../../testing/fake-provider';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const LEAD: ProjectView = { kind: 'chat', id: 'lead', name: 'Lead', node: { provider: 'claude' } };
const FILES = [
    { path: '.env', size: 120, link: false },
    { path: '.env.shared', size: 20, link: true },
    { path: 'data/app.sqlite', size: 4_000_000, link: false }
];

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let listed: WorktreeFilesResult;
let uncopied: UncopiedFile[];

function text(): string {
    return dialog()?.textContent ?? '';
}

function box(path: string): HTMLElement | null {
    return dialog()?.querySelector<HTMLElement>(`[role="checkbox"][aria-label="${path}"]`) ?? null;
}

async function toggle(path: string): Promise<void> {
    await clickOn(box(path)!.closest('label')!);
}

function chatStarted(): boolean {
    return machine.requests('chat.create').some((request) => request.cwd === '/work/atlas-try');
}

async function render(): Promise<void> {
    workspace = await openFakeWorkspace(machine, { views: [LEAD] }, { activeViewId: LEAD.id, views: {} });
    page = mount();
    await page.renderApp();
}

async function openChatDialog(): Promise<void> {
    await render();
    await act(async () => newWorktreeChatDialog.set(true));
    await until(() => buttonWithText('Start', dialog()!)?.disabled === false);
}

async function openSettings(): Promise<void> {
    await render();
    await act(async () => projectSettingsAsk.set(true));
    await until(() => tabNamed('Worktrees') !== null);
    await clickOn(tabNamed('Worktrees'));
    await until(() => buttonWithText('Choose…')?.disabled === false);
}

beforeEach(() => {
    localStorage.clear();
    machine = new FakeMachine();
    listed = { choice: null, files: FILES, truncated: false };
    uncopied = [];
    machine.answer('provider.list', () => ({
        providers: [
            fakeProvider('claude', 'Claude Code', {
                models: [{ slug: 'opus', name: 'Opus', legacy: false, isDefault: true, options: [] }],
                defaultModel: 'opus',
                capabilities: { chat: true, terminal: true } as never
            })
        ]
    }));
    machine.answer('git.refs', () => ({ refs: [], current: 'main', stashes: [] }));
    machine.answer('git.ref-commit', () => ({ commit: 'abcdef1234', subject: 'Start' }));
    machine.answer('git.worktree-list', () => ({ worktrees: [] }));
    machine.answer('git.worktree-add', ({ branch }) => ({
        worktree: { path: '/work/atlas-try', branch },
        created: true,
        ...(uncopied.length === 0 ? {} : { uncopied })
    }));
    machine.answer('git.worktreeFiles', () => listed);
    machine.answer('git.worktreeFilesSave', () => ({}));
    machine.answer('project.save', ({ baseRev }) => ({ rev: baseRev + 1 }) as never);
    machine.answer('chat.attach', () => {
        throw new TransportError('chat-not-found', 'No such chat');
    });
});

afterEach(async () => {
    await act(async () => {
        newWorktreeChatDialog.set(false);
        projectSettingsAsk.set(false);
    });
    await page.unmount();
    workspace.close();
});

describe('a new chat in a worktree', () => {
    test('proposes the env files once, and Start keeps what was picked before the worktree is made', async () => {
        await openChatDialog();

        expect(box('.env')?.getAttribute('aria-checked')).toBe('true');
        expect(box('data/app.sqlite')?.getAttribute('aria-checked')).toBe('false');
        expect(box('.env.shared')?.getAttribute('aria-checked')).toBe('false');
        expect(text()).toContain('Link, not copied');
        expect(text()).toContain("gets these, an agent's too.");

        await toggle('data/app.sqlite');
        machine.answer('git.worktree-add', ({ branch }) => {
            expect(machine.requests('git.worktreeFilesSave')).toEqual([{ projectId: 'project-atlas', files: ['.env', 'data/app.sqlite'], peers: false }]);

            return { worktree: { path: '/work/atlas-try', branch }, created: true };
        });
        await clickOn(buttonWithText('Start', dialog()!));
        await until(chatStarted);
    });

    test('says in one line what goes along after that, and Change shows a file that is gone', async () => {
        listed = { ...listed, choice: { files: ['.env', '.env.local'], peers: true } };
        await openChatDialog();

        expect(text()).toContain('Copies 1 ignored file');
        expect(box('.env')).toBeNull();

        await clickOn(buttonWithText('Change', dialog()!));

        expect(text()).toContain('Not there anymore');

        await toggle('.env.local');
        await clickOn(buttonWithText('Start', dialog()!));
        await until(chatStarted);

        expect(machine.requests('git.worktreeFilesSave')).toEqual([{ projectId: 'project-atlas', files: ['.env'], peers: true }]);
    });

    test('says so when there is nothing to copy, and keeps no choice', async () => {
        listed = { ...listed, files: [] };
        await openChatDialog();

        expect(text()).toContain('This project has no ignored files to copy.');

        await clickOn(buttonWithText('Start', dialog()!));
        await until(chatStarted);

        expect(machine.requests('git.worktreeFilesSave')).toEqual([]);
    });

    test('copies nothing over the files of a worktree the branch already has', async () => {
        await openChatDialog();
        const branch = dialog()!.querySelector('input')!.value;
        await act(async () => newWorktreeChatDialog.set(false));
        machine.answer('git.worktree-list', () => ({ worktrees: [{ path: '/work/atlas-try', branch }] }));
        machine.answer('git.refs', () => ({ refs: [], current: 'main', stashes: [] }));
        await act(async () => newWorktreeChatDialog.set(true));
        await until(() => dialog()?.querySelector('input') !== null);
        const input = dialog()!.querySelector('input')!;
        await act(async () => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, branch);
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });

        await until(() => text().includes('The files in it stay as they are.'));
        expect(box('.env')).toBeNull();
    });

    test('that misses a file does not start until the person says so or another try brings it', async () => {
        uncopied = [{ path: '.env', message: 'permission denied' }];
        machine.answer('git.worktreeFilesCopy', () => ({ uncopied }));
        await openChatDialog();
        await clickOn(buttonWithText('Start', dialog()!));
        await until(() => text().includes('Could not copy .env to the worktree. The chat has not started.'));

        expect(text()).toContain('permission denied');
        expect(chatStarted()).toBe(false);

        await clickOn(buttonWithText('Try again', dialog()!));
        await until(() => buttonWithText('Try again', dialog()!)?.disabled === false);

        expect(machine.requests('git.worktreeFilesCopy')).toEqual([{ projectId: 'project-atlas', path: '/work/atlas-try' }]);
        expect(chatStarted()).toBe(false);

        uncopied = [];
        await clickOn(buttonWithText('Try again', dialog()!));
        await until(chatStarted);

        expect(machine.requests('git.worktree-add')).toHaveLength(1);
    });

    test('that misses a file starts without it when the person says so', async () => {
        uncopied = [{ path: '.env', message: 'permission denied' }];
        await openChatDialog();
        await clickOn(buttonWithText('Start', dialog()!));
        await until(() => buttonWithText('Start without it', dialog()!) !== null);
        await clickOn(buttonWithText('Start without it', dialog()!));
        await until(chatStarted);
    });
});

describe('the worktrees of a project in its settings', () => {
    test('nothing is chosen until a person saves the list', async () => {
        await openSettings();

        expect(text()).toContain('Copies no ignored files');

        await clickOn(buttonWithText('Choose…'));
        expect(machine.requests('git.worktreeFilesSave')).toEqual([]);

        await clickOn(buttonWithText('Save'));
        await until(() => text().includes('1 file: .env'));

        expect(machine.requests('git.worktreeFilesSave')).toEqual([{ projectId: 'project-atlas', files: ['.env'], peers: false }]);
    });

    test('a person turns the files on for agents of other machines, which starts off', async () => {
        listed = { ...listed, choice: { files: ['.env'], peers: false } };
        await openSettings();
        const peers = (): HTMLElement => dialog()!.querySelector<HTMLElement>('[role="switch"][aria-label="Copy for agents of other machines"]')!;

        expect(peers().getAttribute('aria-checked')).toBe('false');

        await clickOn(peers());
        await until(() => peers().getAttribute('aria-checked') === 'true');

        expect(machine.requests('git.worktreeFilesSave')).toEqual([{ projectId: 'project-atlas', files: ['.env'], peers: true }]);
    });
});
