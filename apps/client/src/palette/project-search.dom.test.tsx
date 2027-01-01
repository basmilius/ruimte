import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { useChats } from '@adecore/agents-react/state';
import { REQUEST_SCHEMAS, type Plan, type ProjectSearchHit, type ProjectSearchKind, type ProjectSearchResult, type ProjectView } from '@ruimte/contracts';
import { act } from 'react';
import { usePlans } from '@/plan/plans';
import { useFiles } from '@/state/files';
import { endpointKey } from '@/state/keys';
import { useTasks } from '@/state/tasks';
import { useUi } from '@/state/ui';
import { foundTextDialog } from '@/surface/found-text';
import { TransportError } from '@/transport-api/transport';
import { chatInfoOf } from '../../testing/chat-info';
import { clickOn, mount, pressKey, until, type Mounted } from '../../testing/dom';
import { buttonWithText, everything } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { claudeProvider } from '../../testing/fake-provider';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { taskOf } from '../../testing/task';

const ENDPOINT = 'fake-machine';
const CHAT = { kind: 'chat', id: 'chat-totals', name: 'Order totals', node: { provider: 'claude' } } as ProjectView;
const AUDITOR = 'chat-auditor';
const PLAN: Plan = {
    id: 'plan-rounding',
    rev: 1,
    createdAt: '2026-11-04T09:00:00.000Z',
    meta: { title: 'Fix rounding', kind: 'steps', checks: 'anyone' },
    items: [{ type: 'step', id: 'round', title: 'Round half to even' }]
};
const HASH = 'a'.repeat(40);
const FOUND = { matchStart: 0, matchLength: 5, at: 1_700_000_000_000 };

const MESSAGE: ProjectSearchHit = { ...FOUND, type: 'message', chatId: CHAT.id, itemId: 'item-1', title: 'Order totals', snippet: 'Round the message' };
const RESULT: ProjectSearchHit = {
    ...FOUND,
    type: 'result',
    taskId: 'task-1',
    title: 'Audit money math',
    openedBy: 'Order totals',
    snippet: 'Round the result'
};
const PLAN_HIT: ProjectSearchHit = {
    ...FOUND,
    type: 'plan',
    chatId: CHAT.id,
    planId: PLAN.id,
    title: PLAN.meta.title,
    finished: 0,
    total: 1,
    chatTitle: 'Order totals',
    snippet: 'Round the plan'
};
const ARTIFACT: ProjectSearchHit = {
    ...FOUND,
    type: 'artifact',
    artifactId: 'artifact-1',
    title: 'Round the report',
    kind: 'html',
    version: 4,
    chatTitle: 'Order totals',
    snippet: 'Round the report'
};

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let found: Partial<Record<ProjectSearchKind, ProjectSearchHit[]>>;

function commit(index: number): ProjectSearchHit {
    return {
        ...FOUND,
        type: 'commit',
        cwd: '/work/atlas',
        hash: index === 0 ? HASH : String(index).repeat(40),
        shortHash: index === 0 ? HASH.slice(0, 7) : String(index).repeat(7),
        chats: index === 0 ? ['Order totals'] : [],
        snippet: `Round commit ${index}`
    };
}

function answerOf(hits: ProjectSearchHit[] = []): ProjectSearchResult {
    return { hits, truncated: false, failed: [], cancelled: false };
}

function field(): HTMLInputElement {
    return document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
}

function rows(): HTMLElement[] {
    return [...document.querySelectorAll<HTMLElement>('[role="option"]')];
}

function rowOf(text: string): HTMLElement | undefined {
    return rows().find((row) => row.textContent?.includes(text) === true);
}

function groups(): Array<[label: string, rows: number]> {
    return [...document.querySelectorAll('[role="dialog"] [role="group"]')].map((group) => [
        document.getElementById(group.getAttribute('aria-labelledby') ?? '')?.textContent ?? '',
        group.querySelectorAll('[role="option"]').length
    ]);
}

function filters(): string[] {
    return [...document.querySelectorAll('[role="dialog"] [role="radio"]')].map((option) => option.textContent ?? '');
}

function pickedFilter(): string | null | undefined {
    return document.querySelector('[role="dialog"] [role="radio"][aria-checked="true"]')?.textContent;
}

async function search(text: string): Promise<void> {
    await act(async () => {
        const input = field();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
        input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    });
}

async function openSearch(): Promise<void> {
    await act(async () => useUi.getState().openChatSearch());
    await until(() => field() !== null && document.activeElement === field());
}

beforeEach(async () => {
    localStorage.clear();
    found = {};
    machine = new FakeMachine();
    machine.answer('provider.list', () => ({ providers: [claudeProvider()] }));
    machine.answer('chat.attach', ({ chatId }) => ({ info: chatInfoOf(chatId), items: [], seq: 0 }) as never);
    machine.answer('chat.external', () => ({ sessions: [], failed: [] }));
    machine.answer('plan.list', () => ({ plans: [{ chatId: CHAT.id, plan: PLAN }] }));
    machine.answer('project.search', ({ kind }) => answerOf(found[kind]));
    machine.answer('project.searchCancel', () => ({}));
    workspace = await openFakeWorkspace(machine, { views: [CHAT] }, { activeViewId: CHAT.id, views: {} });
    page = mount();
    await page.renderApp();
});

afterEach(async () => {
    await act(async () => useUi.getState().setPaletteOpen(false));
    await page.unmount();
    useTasks.getState().forget(ENDPOINT);
    workspace.close();
});

describe('searching the project from the palette', () => {
    test('groups what it finds per kind, three of each, and shows the rest of one kind on request', async () => {
        found = { chats: [MESSAGE], agents: [RESULT], plans: [PLAN_HIT], output: [ARTIFACT], commits: [0, 1, 2, 3, 4].map(commit) };
        await openSearch();
        await search('round');
        await until(() => rows().length === 7);

        expect(groups()).toEqual([
            ['Chats', 1],
            ['Agent work', 1],
            ['Plans', 1],
            ['Output', 1],
            ['CommitsShow all 5', 3]
        ]);
        expect(filters()).toEqual(['All', 'Chats 1', 'Agent work 1', 'Plans 1', 'Output 1', 'Commits 5']);
        expect(rowOf('Round the result')?.textContent).toContain('Audit money math, for Order totals');
        expect(rowOf('Round the report')?.textContent).toContain('Version 4, from Order totals');
        expect(rowOf('Round commit 0')?.textContent).toContain('Order totals');

        await clickOn(buttonWithText('Show all 5'));
        await until(() => rows().length === 5);

        expect(groups()).toEqual([['Commits', 5]]);
        expect(pickedFilter()).toBe('Commits 5');
    });

    test('goes from one kind back to all of them before it leaves the search', async () => {
        await openSearch();
        await clickOn([...document.querySelectorAll('[role="radio"]')].find((option) => option.textContent === 'Plans') as HTMLElement);
        await pressKey(field(), 'Backspace');

        expect(pickedFilter()).toBe('All');
        expect(useUi.getState().paletteMode).toBe('chats');

        await pressKey(field(), 'Backspace');

        expect(useUi.getState().paletteMode).toBe('default');
    });

    test('shows what is found while another kind is still searching, and names the one it waits for', async () => {
        const slow = Promise.withResolvers<ProjectSearchResult>();
        machine.answer('project.search', ({ kind }) => (kind === 'commits' ? (slow.promise as never) : answerOf(kind === 'chats' ? [MESSAGE] : [])));
        await openSearch();
        await search('round');
        await until(() => rowOf('Round the message') !== undefined && everything().includes('Searching: Commits'));

        expect(filters()).toContain('Commits');

        await act(async () => slow.resolve(answerOf([commit(0)])));
        await until(() => rowOf('Round commit 0') !== undefined);

        expect(everything()).not.toContain('Searching: ');
    });

    test('asks the machine to stop the search a new word replaces, and drops its late answer', async () => {
        const late = Promise.withResolvers<ProjectSearchResult>();
        machine.answer('project.search', ({ query, kind }) => (query === 'round' && kind === 'chats' ? (late.promise as never) : answerOf()));
        await openSearch();
        await search('round');
        await until(() => machine.requests('project.search').length === 5);
        await search('rounding');
        await until(() => machine.requests('project.searchCancel').length === 1 && everything().includes('Nothing in this project matches'));
        await act(async () => late.resolve(answerOf([MESSAGE])));

        expect(machine.requests('project.searchCancel')[0]!.searchId).toBe(machine.requests('project.search')[0]!.searchId);
        expect(rows()).toHaveLength(0);
    });

    test('says that nothing matches and offers the same words in the files', async () => {
        await openSearch();
        await search('round');
        await until(() => everything().includes('Nothing in this project matches'));
        await clickOn(buttonWithText('Find in files'));

        expect(useUi.getState()).toMatchObject({ paletteMode: 'grep', paletteSeed: 'round' });
    });

    test('keeps what the other kinds found when one cannot be searched, and says which', async () => {
        machine.answer('project.search', ({ kind }) => {
            if (kind === 'commits') {
                throw new TransportError('git-failed', 'The repository is locked');
            }

            return { ...answerOf(kind === 'chats' ? [MESSAGE] : []), failed: kind === 'plans' ? [{ title: 'Old chat', reason: 'Unreadable' }] : [] };
        });
        await openSearch();
        await search('round');
        await until(() => everything().includes('Could not search: Commits'));

        expect(rowOf('Round the message')).toBeDefined();
        expect(everything()).toContain('Could not read 1 item');
        expect(everything()).not.toContain('Nothing in this project matches');
    });

    test('says that the machine is away, and searches again once it is back', async () => {
        found = { chats: [MESSAGE] };
        await openSearch();
        await act(async () => machine.drop());
        await search('round');
        await until(() => everything().includes('The machine is not connected.'));

        expect(machine.requests('project.search')).toHaveLength(0);

        await act(async () => machine.reopen());
        await until(() => rowOf('Round the message') !== undefined);
    });

    test('searches the chats alone on a machine that cannot search the rest', async () => {
        const older = Object.keys(REQUEST_SCHEMAS).filter((type) => !type.startsWith('project.search')) as Array<keyof typeof REQUEST_SCHEMAS>;
        await act(async () => machine.answersOnly(older));
        machine.answer('chat.search', () => ({
            hits: [
                {
                    chatId: CHAT.id,
                    itemId: 'item-1',
                    author: 'person' as const,
                    createdAt: FOUND.at,
                    snippet: 'Round the message',
                    matchStart: 0,
                    matchLength: 5
                }
            ],
            chats: [{ chatId: CHAT.id, title: 'Order totals' }],
            searched: 1,
            failed: [],
            truncated: false,
            cancelled: false
        }));
        await openSearch();
        await search('round');
        await until(() => rowOf('Round the message') !== undefined);

        expect(filters()).toEqual([]);
        expect(machine.requests('project.search')).toHaveLength(0);
    });
});

describe('opening what the search found', () => {
    async function pick(kind: ProjectSearchKind, hit: ProjectSearchHit): Promise<void> {
        found = { [kind]: [hit] };
        await openSearch();
        await search('round');
        await until(() => rowOf(hit.snippet) !== undefined);
        await clickOn(rowOf(hit.snippet)!);
        await until(() => field() === null);
    }

    test('the result of an agent whose chat is gone, with the way to the chat that asked for it', async () => {
        const task = taskOf('task-1', { projectId: 'project-atlas', parentId: CHAT.id, childId: AUDITOR, title: 'Audit money math' });
        useTasks.getState().putTask(ENDPOINT, { ...task, status: 'done', settledAt: 2, result: { text: 'Three places round **twice**.', at: 2 } } as never);
        await pick('agents', RESULT);
        await until(() => everything().includes('Three places round twice.'));

        expect(everything()).toContain('For Order totals');
        expect(buttonWithText('Go to chat')).not.toBeNull();
    });

    test('a result the task list left out is asked for, and says so when it cannot be read', async () => {
        const listed = taskOf('task-1', {
            projectId: 'project-atlas',
            parentId: CHAT.id,
            childId: AUDITOR,
            title: 'Audit money math',
            prompt: '',
            status: 'done',
            settledAt: 2
        });
        useTasks.getState().putTask(ENDPOINT, listed);
        machine.answer('task.read', () => ({ task: null }));
        await pick('agents', RESULT);
        await until(() => everything().includes('The text could not be shown'));

        await act(async () => foundTextDialog.set(null));
        machine.answer('task.read', () => ({ task: { ...listed, result: { text: 'Three places round **twice**.', source: 'done', at: 2 } } }) as never);
        await act(async () => foundTextDialog.set({ kind: 'result', endpointId: ENDPOINT, taskId: 'task-1' }));
        await until(() => everything().includes('Three places round twice.'));

        expect(machine.requests('task.read').at(-1)).toEqual({ taskId: 'task-1' });
    });

    test('the chat of a hidden agent, and its plan over the window', async () => {
        const audit: Plan = { ...PLAN, id: 'plan-audit', items: [{ type: 'step', id: 'list', title: 'List every rounding' }] };
        machine.answer('plan.list', () => ({ plans: [{ chatId: AUDITOR, plan: audit }] }));
        useTasks.getState().putTask(ENDPOINT, taskOf('task-1', { projectId: 'project-atlas', parentId: CHAT.id, childId: AUDITOR, title: 'Audit' }));
        await act(async () => {
            useChats.getState().status(endpointKey(ENDPOINT, AUDITOR), chatInfoOf(AUDITOR));
            usePlans.setState({ byChat: { [endpointKey(ENDPOINT, AUDITOR)]: [audit] } });
        });
        await pick('plans', { ...PLAN_HIT, chatId: AUDITOR, planId: audit.id } as ProjectSearchHit);
        await until(() => everything().includes('List every rounding'));
        await act(async () => foundTextDialog.set(null));
        await pick('agents', { ...MESSAGE, chatId: AUDITOR, title: 'Audit', openedBy: 'Order totals' } as ProjectSearchHit);
        await until(() => machine.requests('chat.attach').some(({ chatId }) => chatId === AUDITOR));
    });

    test('a plan beside its chat', async () => {
        await pick('plans', PLAN_HIT);
        await until(() => everything().includes('Round half to even'));
    });

    test('an artifact in a tab', async () => {
        await pick('output', ARTIFACT);

        expect(JSON.stringify(useFiles.getState())).toContain('artifact-1');
    });

    test('the changes of a commit', async () => {
        await pick('commits', commit(0));
        await until(() => machine.requests('git.diff').some((request) => JSON.stringify(request).includes(HASH)));
    });
});
