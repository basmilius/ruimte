import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import type { GitCommit, ProjectView, ProvenanceCommit, ProvenanceCommitChat } from '@ruimte/contracts';
import { act } from 'react';
import { useDocument } from '@/state/document';
import { useGit } from '@/state/git';
import { useServers } from '@/state/server';
import { useUi } from '@/state/ui';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText, everything, menuItem } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { gitStatus } from '../../testing/project-fixtures';

const FOLDER = '/work/atlas';
const COMMITTED_AT = 1_700_000_000;
const IMPORT = 'chat-import';
const CHECKOUT = 'chat-checkout';
const VIEWS: ProjectView[] = [
    { kind: 'chat', id: IMPORT, name: 'Import customers', node: { provider: 'codex' } },
    { kind: 'chat', id: CHECKOUT, name: 'Checkout cleanup', node: { provider: 'claude' } }
] as ProjectView[];

const ROUNDING = 'a'.repeat(40);
const README = 'b'.repeat(40);

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let known: ProvenanceCommit[];

function commit(hash: string, subject: string): GitCommit {
    return { hash, shortHash: hash.slice(0, 7), subject, author: 'Ada', at: COMMITTED_AT, refs: [] };
}

function from(chatId: string, title: string, extra: Partial<ProvenanceCommitChat> = {}): ProvenanceCommitChat {
    return { chatId, title, provider: 'claude', certain: true, ...extra };
}

function marks(): string[] {
    return [...document.querySelectorAll('[role="img"]')].map((mark) => mark.getAttribute('aria-label') ?? '').filter((name) => /from /i.test(name));
}

function rowOf(subject: string): HTMLElement {
    return [...document.querySelectorAll<HTMLElement>('button')].find((button) => button.textContent?.includes(subject) === true)!;
}

async function openLog(...commits: ProvenanceCommit[]): Promise<void> {
    known = commits;
    workspace = await openFakeWorkspace(machine, { views: VIEWS }, { activeViewId: CHECKOUT, views: {} });
    page = mount();
    await page.renderApp();
    await act(async () => useUi.getState().setPanel({ open: true, kind: 'git' }));
    await until(() => everything().includes('Round half to even'));
}

async function openCommit(): Promise<void> {
    await clickOn(rowOf('Round half to even'));
    await until(() => everything().includes(`Ada · `));
}

beforeEach(() => {
    setSystemTime(new Date((COMMITTED_AT + 7200) * 1000));
    localStorage.clear();
    machine = new FakeMachine();
    machine.answer('git.repos', () => ({ repos: [{ path: FOLDER, label: 'atlas', kind: 'root' as const }], truncated: false }));
    machine.answer('git.status', () => gitStatus({ files: [] }));
    machine.answer('git.log', () => ({ commits: [commit(ROUNDING, 'Round half to even'), commit(README, 'Fix a typo')], cursor: null }));
    machine.answer('git.diff', () => ({ path: '', diff: '', added: 0, deleted: 0, binary: false, files: [], commit: commit(ROUNDING, 'Round half to even') }));
    machine.answer('provenance.commits', ({ hashes }) => ({ commits: known.filter(({ hash }) => hashes.includes(hash)) }));
});

afterEach(async () => {
    await act(async () => {
        useUi.getState().setPanel({ open: false, kind: 'git' });
        useGit.getState().setListMode('changes');
    });
    await page.unmount();
    workspace.close();
    useServers.getState().forget('fake-machine');
    setSystemTime();
});

describe('the chat a commit came from', () => {
    test('has its mark in the log, and a commit of a person has none', async () => {
        await openLog({ hash: ROUNDING, chats: [from(IMPORT, 'Import customers')] });
        await until(() => marks().length > 0);

        expect(marks()).toEqual(['From Import customers']);
        expect(machine.requests('provenance.commits').at(-1)).toEqual({ cwd: FOLDER, hashes: [ROUNDING, README] });
    });

    test('appears once the machine noted it, when the log already shows the commit', async () => {
        await openLog();
        expect(marks()).toEqual([]);

        known = [{ hash: ROUNDING, chats: [from(IMPORT, 'Import customers', { certain: false })] }];
        await act(async () => machine.emit('provenance.committed', { projectId: 'project', hashes: [ROUNDING] }));
        await until(() => marks().length > 0);

        expect(marks()).toEqual(['Possibly from Import customers']);
    });

    test('opens from the menu of the commit in the log', async () => {
        await openLog({ hash: ROUNDING, chats: [from(IMPORT, 'Import customers'), from('chat-gone', 'Old chat', { deleted: true })] });
        await until(() => marks().length > 0);
        await act(async () => {
            rowOf('Round half to even').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 40, button: 2 }));
        });
        await until(() => menuItem('Open Import customers') !== null);
        expect(menuItem('Open Old chat')).toBeNull();

        await clickOn(menuItem('Open Import customers'));
        await until(() => useDocument.getState().activeViewId === IMPORT);
    });

    test('stands with its turn and prompt in the commit, and leads back to that turn', async () => {
        await openLog({
            hash: ROUNDING,
            mergedFrom: 'agent/rounding',
            chats: [from(IMPORT, 'Import customers', { turnId: 'turn-12', turn: 12, prompt: 'Round the totals', openedBy: 'Checkout cleanup' })]
        });
        await openCommit();
        await until(() => buttonWithText('Open chat at turn 12') !== null);

        expect(everything()).toContain('Turn 12');
        expect(everything()).toContain('Round the totals');
        expect(everything()).toContain('Opened by Checkout cleanup. Merged from agent/rounding.');

        await clickOn(buttonWithText('Open chat at turn 12'));
        await until(() => useDocument.getState().activeViewId === IMPORT);
    });

    test('is only possible without a turn or a prompt, and says that it is not certain', async () => {
        await openLog({
            hash: ROUNDING,
            chats: [from(IMPORT, 'Import customers', { certain: false, turnId: 'turn-12', turn: 12, prompt: 'Round the totals' })]
        });
        await openCommit();
        await until(() => buttonWithText('Open chat') !== null);

        expect(everything()).toContain('Possibly from');
        expect(everything()).toContain('Something else may have written part of this commit.');
        expect(everything()).not.toContain('Turn 12');
        expect(everything()).not.toContain('Round the totals');
    });

    test('is one of two when two chats were at work', async () => {
        await openLog({
            hash: ROUNDING,
            chats: [from(IMPORT, 'Import customers', { certain: false }), from(CHECKOUT, 'Checkout cleanup', { certain: false })]
        });
        await openCommit();
        await until(() => everything().includes('Possibly from one of these'));

        expect([...document.querySelectorAll('button')].filter((button) => button.textContent === 'Open chat')).toHaveLength(2);
    });

    test('keeps its title and loses its button once it is deleted', async () => {
        await openLog({ hash: ROUNDING, chats: [from('chat-gone', 'Old chat', { deleted: true, turnId: 'turn-2', turn: 2 })] });
        await openCommit();
        await until(() => everything().includes('This chat was deleted.'));

        expect(everything()).toContain('Old chat');
        expect(buttonWithText('Open chat at turn 2')).toBeNull();
        expect(buttonWithText('Open chat')).toBeNull();
    });
});
