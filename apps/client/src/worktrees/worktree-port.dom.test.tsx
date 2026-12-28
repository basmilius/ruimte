import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { REQUEST_SCHEMAS, type ProjectView, type RequestType, type Worktree, type WorktreeFilesResult, type WorktreePortResult } from '@ruimte/contracts';
import { act } from 'react';
import { projectSettingsAsk } from '@/project/dialogs';
import { newWorktreeChatDialog } from '@/worktrees/dialogs';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText, dialog, tabNamed } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { fakeProvider } from '../../testing/fake-provider';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const PROJECT_ID = 'project-atlas';
const LEAD: ProjectView = { kind: 'chat', id: 'lead', name: 'Lead', node: { provider: 'claude' } };
const REUSED: Worktree = { path: '/work/atlas-totals', branch: 'agent/totals', port: 4312 };

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let files: WorktreeFilesResult;
let settings: { on: boolean; variable: string };
let taken: Record<number, NonNullable<WorktreePortResult['taken']>>;

function text(): string {
    return dialog()?.textContent ?? '';
}

function field(label: string): HTMLInputElement | null {
    const labelled = dialog()?.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
    const named = [...(dialog()?.querySelectorAll('label') ?? [])].find((candidate) => candidate.textContent?.startsWith(label) === true);

    return labelled ?? named?.querySelector('input') ?? (named?.htmlFor ? (document.getElementById(named.htmlFor) as HTMLInputElement | null) : null);
}

async function type(label: string, value: string): Promise<void> {
    const input = field(label)!;
    await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
    });
}

function start(): HTMLButtonElement | null {
    return buttonWithText('Start', dialog()!);
}

async function render(): Promise<void> {
    workspace = await openFakeWorkspace(machine, { views: [LEAD] }, { activeViewId: LEAD.id, views: {} });
    page = mount();
    await page.renderApp();
}

async function openChatDialog(): Promise<void> {
    await render();
    await act(async () => newWorktreeChatDialog.set(true));
    await until(() => dialog() !== null && start()?.disabled === false);
}

async function openSettings(): Promise<void> {
    await render();
    await act(async () => projectSettingsAsk.set(true));
    await until(() => tabNamed('Worktrees') !== null);
    await clickOn(tabNamed('Worktrees'));
    await until(() => field('Variable for the port') !== null);
}

beforeEach(() => {
    localStorage.clear();
    machine = new FakeMachine();
    files = { choice: null, files: [], truncated: false };
    settings = { on: true, variable: 'PORT' };
    taken = {};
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
    machine.answer('git.worktree-list', () => ({ worktrees: [REUSED] }));
    machine.answer('git.worktree-add', ({ branch }) => ({ worktree: { path: '/work/atlas-try', branch }, created: true }));
    machine.answer('git.worktreeFiles', () => files);
    machine.answer('git.worktreePort', ({ port }) => {
        const holder = port === undefined ? undefined : taken[port];

        return { ...settings, port: port === undefined ? 4310 : holder === undefined ? port : 4311, ...(holder === undefined ? {} : { taken: holder }) };
    });
    machine.answer('git.worktreePortSave', () => ({}));
    machine.answer('project.save', ({ baseRev }) => ({ rev: baseRev + 1 }) as never);
});

afterEach(async () => {
    await act(async () => {
        newWorktreeChatDialog.set(false);
        projectSettingsAsk.set(false);
    });
    await page.unmount();
    workspace.close();
});

describe('the port of a new chat in a worktree', () => {
    test('stands beside the note that there is nothing to copy, and the machine keeps the choice', async () => {
        await openChatDialog();
        await until(() => field('Port') !== null);

        expect(text()).toContain('This project has no ignored files to copy.');
        expect(field('Port')!.value).toBe('4310');
        expect(text()).toContain('Free now. Launches in this worktree use it.');

        await clickOn(start());
        await until(() => machine.requests('git.worktree-add').length === 1);

        expect(machine.requests('git.worktree-add')[0]).not.toHaveProperty('port');
    });

    test('a typed port that a launch uses names it with one that is free, and holds Start', async () => {
        taken = { 3000: { by: 'launch', name: 'Web' } };
        await openChatDialog();
        await until(() => field('Port') !== null);
        await type('Port', '3000');

        expect(start()?.disabled).toBe(true);
        await until(() => text().includes('Web already uses this port. 4311 is free.'));
        expect(start()?.disabled).toBe(true);

        await type('Port', '4311');
        await until(() => start()?.disabled === false);
        await clickOn(start());
        await until(() => machine.requests('git.worktree-add').length === 1);

        expect(machine.requests('git.worktree-add')[0]).toMatchObject({ port: 4311 });
    });

    test('text that is no port holds Start, and an empty field leaves the port to the machine', async () => {
        await openChatDialog();
        await until(() => field('Port') !== null);
        await type('Port', '70000');

        expect(text()).toContain('Use a number from 1 to 65535.');
        expect(start()?.disabled).toBe(true);

        await type('Port', '');
        expect(start()?.disabled).toBe(false);
    });

    test('is one line with Change once the files were chosen', async () => {
        files = { choice: { files: ['.env'], peers: false }, files: [{ path: '.env', size: 1, link: false }], truncated: false };
        await openChatDialog();
        await until(() => text().includes('Port 4310'));

        expect(text()).toContain('Free now');
        expect(field('Port')).toBeNull();

        await clickOn(dialog()!.querySelector<HTMLElement>('button[aria-label="Change port"]'));
        expect(field('Port')!.value).toBe('4310');
    });

    test('a branch that has a worktree shows the port of that one', async () => {
        await openChatDialog();
        await until(() => field('Port') !== null);
        await type('Branch name', REUSED.branch);
        await until(() => text().includes('Port 4312'));

        expect(field('Port')).toBeNull();
    });

    test('is not there when the project gives its worktrees none, nor on a machine without it', async () => {
        settings = { on: false, variable: 'PORT' };
        await openChatDialog();
        await until(() => machine.requests('git.worktreePort').length === 1);
        expect(field('Port')).toBeNull();

        await act(async () => newWorktreeChatDialog.set(false));
        await page.unmount();
        workspace.close();
        machine.answersOnly(Object.keys(REQUEST_SCHEMAS).filter((name) => !name.startsWith('git.worktreePort')) as RequestType[]);
        await openChatDialog();
        expect(field('Port')).toBeNull();
        expect(machine.requests('git.worktreePort')).toHaveLength(1);
    });
});

describe('the port in the project settings', () => {
    test('a person names the variable, and turns the ports off', async () => {
        await openSettings();
        await type('Variable for the port', '1PORT');
        expect(text()).toContain('Use letters, digits and underscores. Do not start with a digit.');

        await type('Variable for the port', 'WEB_PORT');
        await act(async () => field('Variable for the port')!.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
        await until(() => machine.requests('git.worktreePortSave').length === 1);
        await until(() => field('Variable for the port')?.disabled === false);
        await clickOn(dialog()!.querySelector<HTMLElement>('[role="switch"][aria-label="Own port for each worktree"]'));
        await until(() => machine.requests('git.worktreePortSave').length === 2);

        expect(machine.requests('git.worktreePortSave')).toEqual([
            { projectId: PROJECT_ID, on: true, variable: 'WEB_PORT' },
            { projectId: PROJECT_ID, on: false, variable: 'WEB_PORT' }
        ]);
        await until(() => field('Variable for the port')?.disabled === true);
    });
});
