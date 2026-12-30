import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
    REQUEST_SCHEMAS,
    type GitDiffScope,
    type GitFile,
    type GitFileState,
    type ProjectView,
    type ProvenanceFile,
    type ProvenanceFileChat,
    type RequestType
} from '@ruimte/contracts';
import { act } from 'react';
import { SYNTHETIC_PREFIX } from '@/files/git-tree';
import { fileTabOf, placeTab, useFiles, type FileTab } from '@/state/files';
import { useGit } from '@/state/git';
import { useServers } from '@/state/server';
import { useUi } from '@/state/ui';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText, chip, everything, menuItem, menuLabels, treeRow } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { gitStatus } from '../../testing/project-fixtures';

const FOLDER = '/work/atlas';
const IMPORT = 'chat-import';
const CHECKOUT = 'chat-checkout';
const VIEWS: ProjectView[] = [
    { kind: 'chat', id: IMPORT, name: 'Import customers', node: { provider: 'codex' } },
    { kind: 'chat', id: CHECKOUT, name: 'Checkout cleanup', node: { provider: 'claude' } }
] as ProjectView[];

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let states: Record<string, GitFileState>;
let written: ProvenanceFile[];

function wrote(chatId: string, extra: Partial<ProvenanceFileChat> = {}): ProvenanceFileChat {
    return { chatId, turnId: 'turn-1', changes: 2, pending: 2, via: 'tool', ...extra };
}

function writtenIn(files: Record<string, ProvenanceFileChat[]>): ProvenanceFile[] {
    return Object.entries(files).map(([path, chats]) => ({ path: `${FOLDER}/${path}`, chats }));
}

async function openPanel(): Promise<void> {
    workspace = await openFakeWorkspace(machine, { views: VIEWS }, { activeViewId: CHECKOUT, views: {} });
    page = mount();
    await page.renderApp();
    await act(async () => useUi.getState().setPanel({ open: true, kind: 'git' }));
    await until(() => row('README.md') !== null);
}

function row(path: string, group = 'Changes'): HTMLElement | null {
    return treeRow(`${SYNTHETIC_PREFIX}${group}/${path}`);
}

function groupRow(group: string): HTMLElement | null {
    return treeRow(`${SYNTHETIC_PREFIX}${group}/`);
}

/* happy-dom hands React no event from inside the shadow root, so the right click lands on the host with the path of its row. */
async function openRowMenu(path: string): Promise<void> {
    const host = document.querySelector<HTMLElement>('.adecore-file-tree-host')!;
    host.dataset.itemPath = row(path)!.dataset.itemPath;
    await act(async () => {
        host.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, composed: true, clientX: 40, clientY: 40, button: 2 }));
    });
    delete host.dataset.itemPath;
    await until(() => menuItem('Open changes') !== null);
}

function marks(): string[] {
    return [...document.querySelectorAll('.adecore-tree-decoration [role="img"]')].map((mark) => mark.getAttribute('aria-label') ?? '');
}

function staged() {
    return machine.requests('git.stage');
}

beforeEach(() => {
    localStorage.clear();
    states = { 'README.md': 'unstaged', 'import.ts': 'unstaged', 'columns.ts': 'unstaged', 'invoice.ts': 'unstaged', 'bun.lock': 'unstaged' };
    written = writtenIn({
        'import.ts': [wrote(IMPORT)],
        'columns.ts': [wrote(IMPORT, { pending: 0 })],
        'invoice.ts': [wrote(CHECKOUT), wrote(IMPORT, { pending: 1 })],
        'bun.lock': [wrote(IMPORT, { via: 'checkpoint' })]
    });
    machine = new FakeMachine();
    machine.answer('git.repos', () => ({ repos: [{ path: FOLDER, label: 'atlas', kind: 'root' as const }], truncated: false }));
    machine.answer('git.status', () =>
        gitStatus({
            files: Object.entries(states).map(([path, state]): GitFile => ({ path, state, status: 'M', added: 1, deleted: 0, binary: false }))
        })
    );
    machine.answer('git.stage', ({ paths, staged: on }) => {
        for (const path of paths) {
            states[path] = on ? 'staged' : 'unstaged';
        }

        return {};
    });
    machine.answer('provenance.files', ({ paths }) => ({ files: written.filter((file) => paths.includes(file.path)) }));
});

afterEach(async () => {
    await act(async () => {
        useUi.getState().setPanel({ open: false, kind: 'git' });
        useGit.getState().setChangesOrder('folders');
    });
    await page.unmount();
    workspace.close();
    useServers.getState().forget('fake-machine');
});

describe('which chat changed a file, in the git panel', () => {
    test('a file names each chat that wrote in it and what is left to review, and a file of a person names nobody', async () => {
        await openPanel();
        await until(() => marks().length > 0);

        expect(marks().sort()).toEqual([
            'Changed by Checkout cleanup, 2 changes to review',
            'Changed by Import customers, 1 change to review',
            'Changed by Import customers, 2 changes to review',
            'Changed by Import customers, reviewed',
            'Possibly changed by Import customers, 2 changes to review'
        ]);
        expect(everything()).toContain('4 files from 2 chats, 7 to review');
    });

    test('stages everything a chat is sure to have written, the guesses apart, and never a file it shares', async () => {
        await openPanel();
        await until(() => marks().length > 0);
        await openRowMenu('import.ts');
        await until(() => menuItem('Stage everything from this chat') !== null);

        expect(menuLabels()).toContain('Open Import customers');
        expect(menuItem('Stage 1 file it possibly changed')).not.toBeNull();
        await clickOn(menuItem('Stage everything from this chat'));
        await until(() => staged().length === 1);

        expect(staged()[0]).toMatchObject({ paths: ['import.ts', 'columns.ts'], staged: true });
        await until(() => everything().includes('2 files from Import customers'));
    });

    test('the open diffs of the files it staged show the staged side, and no other tab moves', async () => {
        await openPanel();
        await until(() => marks().length > 0);
        const diffOf = (path: string, scope: GitDiffScope): FileTab => ({
            key: `diff:${path}`,
            path,
            view: { kind: 'diff', cwd: FOLDER, scope, staged: false },
            pinned: true
        });
        const elsewhere = '/work/atlas-tree/import.ts';
        const tabs = [
            diffOf(`${FOLDER}/import.ts`, 'worktree'),
            diffOf(`${FOLDER}/columns.ts`, 'base'),
            diffOf(`${FOLDER}/README.md`, 'worktree'),
            diffOf(elsewhere, 'worktree')
        ];
        await act(async () => {
            for (const tab of tabs) {
                useFiles.getState().show(placeTab(useFiles.getState(), tab), 10, { focus: false });
            }
        });
        await openRowMenu('import.ts');
        await until(() => menuItem('Stage everything from this chat') !== null);
        await clickOn(menuItem('Stage everything from this chat'));
        await until(() => staged().length === 1);

        expect(tabs.map(({ key }) => fileTabOf(useFiles.getState(), key)?.view?.staged)).toEqual([true, false, false, false]);
    });

    test('a file of two chats offers to open either, and says so once it is staged without the other chat', async () => {
        await openPanel();
        await until(() => marks().length > 0);
        await openRowMenu('invoice.ts');
        await until(() => menuItem('Open Checkout cleanup') !== null);

        expect(menuItem('Open Import customers')).not.toBeNull();
        expect(menuItem('Stage everything from this chat')).toBeNull();
        await clickOn(menuItem('Stage'));
        await until(() => everything().includes('invoice.ts has changes from Checkout cleanup, Import customers.'));
    });

    test('sorted by chat the list has a group per chat, and one for what no single chat is named for', async () => {
        await openPanel();
        await until(() => marks().length > 0);
        await clickOn(buttonWithText('Chats'));
        await until(() => groupRow('Import customers') !== null);

        expect(row('import.ts', 'Import customers')).not.toBeNull();
        expect(row('invoice.ts', 'More than one chat')).not.toBeNull();
        expect(row('bun.lock', 'Possibly from a chat')).not.toBeNull();
        expect(row('README.md', 'You, or not known')).not.toBeNull();
    });

    test('one chat leaves out the choice, and a chat that is gone can no longer be opened', async () => {
        written = writtenIn({ 'import.ts': [wrote('chat-gone', { pending: 0 })] });
        await openPanel();
        await until(() => marks().length > 0);

        expect(marks()).toEqual(['Changed by Deleted chat, reviewed']);
        expect(everything()).toContain('1 file from Deleted chat, all reviewed');
        expect(buttonWithText('Folders')).toBeNull();
        await openRowMenu('import.ts');
        await until(() => menuItem('Stage everything from this chat') !== null);
        expect(menuItem('Open Deleted chat')).toBeNull();
    });

    test('a machine from before the question is not asked, and the panel looks as it did', async () => {
        machine.answersOnly((Object.keys(REQUEST_SCHEMAS) as RequestType[]).filter((type) => type !== 'provenance.files'));
        await openPanel();
        await until(() => chip('main') !== null);

        expect(machine.requests('provenance.files')).toEqual([]);
        expect(marks()).toEqual([]);
        expect(everything()).not.toContain('to review');
    });
});
