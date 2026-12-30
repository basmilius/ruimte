import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { FsEntry, GitStatus } from '@ruimte/contracts';
import { act } from 'react';
import { useFilesRoot } from '@/state/files-root';
import { useUi } from '@/state/ui';
import { draggedPaths } from '@/surface/canvas/drop';
import { TransportError } from '@/transport-api/transport';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText, chip, everything, installDesktop, menuItem, removeDesktop, treeRow, typeInto } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { emptyCanvas, gitStatus } from '../../testing/project-fixtures';

const FOLDER = '/work/atlas';
const API = `${FOLDER}/api`;
const WEB = `${FOLDER}/web`;
const WORKTREE = '/home/bas/.ruimte/worktrees/atlas/lexer';
const MAIN = emptyCanvas();

const LISTINGS: Record<string, FsEntry[]> = {
    [FOLDER]: [directory(API), directory(WEB), file(`${FOLDER}/Makefile`)],
    [WORKTREE]: [file(`${WORKTREE}/lexer.ts`)]
};

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

function entry(path: string, kind: FsEntry['kind']): FsEntry {
    return { name: path.slice(path.lastIndexOf('/') + 1), path, kind, size: kind === 'file' ? 0 : null, mtime: 0, hidden: false, ignored: false };
}

function file(path: string): FsEntry {
    return entry(path, 'file');
}

function directory(path: string): FsEntry {
    return entry(path, 'directory');
}

function status(branch: string, ahead = 0): GitStatus {
    return gitStatus({ branch, upstream: `origin/${branch}`, ahead });
}

/* The row under a filter, whose text ends in its shortcut. */
function findInFiles(): HTMLElement | null {
    return [...document.body.querySelectorAll<HTMLElement>('button')].find((candidate) => candidate.textContent?.startsWith('Find in files')) ?? null;
}

function filterField(): HTMLInputElement {
    return document.body.querySelector<HTMLInputElement>('input[aria-label="Filter files"]')!;
}

/* What the line under an opened folder says when there is nothing to list. */
function emptyLine(): string | null {
    const line = page.host.querySelector('.adecore-file-tree-host')?.shadowRoot?.querySelector('[data-empty-line="true"]');
    return line?.querySelector<HTMLElement>('[data-item-section="content"]')?.dataset.emptyLabel ?? null;
}

/* happy-dom hands React no event from inside the shadow root, so the event lands on the host with the path of its row. */
async function dispatchOnRow(path: string, event: Event): Promise<void> {
    const host = page.host.querySelector<HTMLElement>('.adecore-file-tree-host')!;
    host.dataset.itemPath = path;
    await act(async () => {
        host.dispatchEvent(event);
    });
    delete host.dataset.itemPath;
}

/* What a drag of the row hands the desktop shell, and what it carries for a drop inside the app. */
async function dragRow(path: string): Promise<{ offered: string[][]; inside: string[] }> {
    const offered: string[][] = [];
    const dataTransfer = new DataTransfer();
    installDesktop({ dragFilesOut: (paths) => void offered.push(paths) });
    await dispatchOnRow(path, Object.assign(new Event('dragstart', { bubbles: true, composed: true }), { dataTransfer }));

    return { offered, inside: draggedPaths(dataTransfer) };
}

async function openPanel(options: { thisMachine?: boolean } = {}): Promise<void> {
    workspace = await openFakeWorkspace(machine, { views: [MAIN] }, { activeViewId: MAIN.id, views: {} }, {}, options);
    page = mount();
    await page.renderApp();
    await act(async () => useUi.getState().setPanel({ open: true, kind: 'files' }));
    await until(() => chip('2 repos') !== null && treeRow('Makefile') !== null);
}

async function closePanel(): Promise<void> {
    await act(async () => useUi.getState().setPanel({ open: false, kind: 'files' }));
    await page.unmount();
    workspace.close();
}

async function rightClick(path: string): Promise<void> {
    await dispatchOnRow(path, new MouseEvent('contextmenu', { bubbles: true, cancelable: true, composed: true, clientX: 40, clientY: 40, button: 2 }));
}

beforeEach(async () => {
    localStorage.clear();
    machine = new FakeMachine();
    machine.answer('fs.list', ({ path }) => ({ path, entries: LISTINGS[path] ?? [], truncated: false }));
    machine.answer('git.repos', () => ({
        repos: [
            { path: API, label: 'api', kind: 'nested' as const },
            { path: WEB, label: 'web', kind: 'nested' as const }
        ],
        truncated: false
    }));
    machine.answer('git.status', ({ cwd }) => (cwd === API ? status('develop', 2) : cwd === WORKTREE ? status('lexer') : status('main')));
    machine.answer('git.worktree-list', () => ({ worktrees: [{ path: WORKTREE, branch: 'lexer' }] }));
    machine.answer('fs.search', () => ({ files: ['api/feeds.yaml', 'web/FeedList.vue'], truncated: false }));
    await openPanel();
});

afterEach(async () => {
    await closePanel();
    removeDesktop();
    useFilesRoot.setState({ picked: {} });
});

describe('the files panel', () => {
    test('a dragged file of this machine is offered to the desktop shell by its full path, beside what a drop inside the app reads', async () => {
        await closePanel();
        // Without the desktop shell this window has no machine of its own.
        installDesktop();
        await openPanel({ thisMachine: true });
        expect(await dragRow('Makefile')).toEqual({ offered: [[`${FOLDER}/Makefile`]], inside: ['Makefile'] });
    });

    test('a dragged file of another machine only goes to a drop inside the app', async () => {
        expect(await dragRow('Makefile')).toEqual({ offered: [], inside: ['Makefile'] });
    });

    test('a worktree picked in the chip roots the tree there, and Project goes back', async () => {
        await clickOn(chip('2 repos'));
        await until(() => menuItem('lexer') !== null);
        await clickOn(menuItem('lexer'));
        await until(() => treeRow('lexer.ts') !== null);
        expect(machine.requests('fs.list')).toContainEqual({ path: WORKTREE, hidden: true });
        expect(chip('lexer')).not.toBeNull();
        expect(treeRow('Makefile')).toBeNull();

        await typeInto(filterField(), 'lex');
        await until(() => machine.requests('fs.search').length > 0);
        expect(machine.requests('fs.search').at(-1)).toEqual({ cwd: WORKTREE, query: 'lex', limit: 200 });
        await typeInto(filterField(), '');

        await clickOn(buttonWithText('Project'));
        await until(() => treeRow('Makefile') !== null);
        expect(chip('2 repos')).not.toBeNull();
        expect(buttonWithText('Project')).toBeNull();
    });

    test('a listing of the folder that arrives after a worktree was picked leaves the tree of the worktree alone', async () => {
        const late = Promise.withResolvers<void>();
        machine.answer('fs.list', async ({ path }) => {
            if (path === FOLDER) {
                await late.promise;
            }
            return { path, entries: path === FOLDER ? [file(`${FOLDER}/new.ts`)] : (LISTINGS[path] ?? []), truncated: false };
        });
        await act(async () => machine.emit('fs.changed', { root: FOLDER, paths: [FOLDER] }));
        await clickOn(chip('2 repos'));
        await until(() => menuItem('lexer') !== null);
        await clickOn(menuItem('lexer'));
        await until(() => treeRow('lexer.ts') !== null);

        await act(async () => late.resolve());
        expect(treeRow('lexer.ts')).not.toBeNull();
    });

    test('the menu of a filtered file leaves out what was selected in the tree before', async () => {
        await clickOn(treeRow('web/'));
        await act(async () => treeRow('Makefile')!.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, metaKey: true, ctrlKey: true })));
        await rightClick('Makefile');
        await until(() => menuItem('Move 2 items to trash…') !== null);
        await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
        await until(() => menuItem('Move 2 items to trash…') === null);

        machine.answer('fs.search', () => ({ files: ['Makefile'], truncated: false }));
        await typeInto(filterField(), 'Make');
        await until(() => treeRow('Makefile') !== null && treeRow('web/') === null);
        await rightClick('Makefile');
        await until(() => menuItem('Open') !== null);
        expect(menuItem('Move 2 items to trash…')).toBeNull();
        await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
        await until(() => menuItem('Open') === null);
    });

    test('the menu of a folder offers no Open, which only a file has', async () => {
        await rightClick('web/');
        await until(() => menuItem('Rename…') !== null);
        expect(menuItem('Open')).toBeNull();
    });

    test('a filter says how many files match and hands its words on to find in files', async () => {
        expect(findInFiles()).toBeNull();
        await act(async () => filterField().focus());
        await typeInto(filterField(), 'Feed');
        await until(() => document.body.querySelector('[aria-label="2 matches"]') !== null);
        expect(document.activeElement).toBe(filterField());
        expect(machine.requests('fs.search').at(-1)).toEqual({ cwd: FOLDER, query: 'Feed', limit: 200 });
        await clickOn(findInFiles());
        expect(useUi.getState().paletteMode).toBe('grep');
        expect(useUi.getState().paletteSeed).toBe('Feed');

        await clickOn(document.body.querySelector<HTMLElement>('button[aria-label="Clear filter"]'));
        expect(filterField().value).toBe('');
        await act(async () => useUi.getState().setPaletteOpen(false));
    });

    test('a repository of the folder shows its branch and how far it is ahead', async () => {
        const decorations = (): string => [...page.host.querySelectorAll('.adecore-tree-decoration')].map((element) => element.textContent).join('|');
        await until(() => decorations().includes('develop'));
        expect(decorations()).toContain('main');
        expect(page.host.querySelector('[aria-label="2 commits to push"]')).not.toBeNull();
    });

    test('a folder says it is empty once it opened and its listing came back with nothing', async () => {
        expect(emptyLine()).toBeNull();
        await clickOn(treeRow('web/'));
        await until(() => emptyLine() !== null);
        expect(emptyLine()).toBe('Empty folder');
        expect(machine.requests('fs.list').some((request) => request.path === WEB)).toBe(true);
        await clickOn(treeRow('web/'));
        await until(() => emptyLine() === null);
    });

    test('a folder that cannot be read says so under its row', async () => {
        machine.answer('fs.list', ({ path }) => {
            if (path === WEB) {
                throw new TransportError('denied', 'You may not read this folder.');
            }
            return { path, entries: LISTINGS[path] ?? [], truncated: false };
        });
        await clickOn(treeRow('web/'));
        await until(() => emptyLine() !== null);
        expect(emptyLine()).toBe('Could not read web: You may not read this folder.');
    });

    test('a root that cannot be read says why, and Try again reads it anew', async () => {
        machine.answer('fs.list', () => {
            throw new TransportError('not-found', 'This folder is gone.');
        });
        await clickOn(chip('2 repos'));
        await until(() => menuItem('lexer') !== null);
        await clickOn(menuItem('lexer'));
        await until(() => everything().includes('Could not read lexer: This folder is gone.'));
        machine.answer('fs.list', ({ path }) => ({ path, entries: LISTINGS[path] ?? [], truncated: false }));
        await clickOn(buttonWithText('Try again'));
        await until(() => treeRow('lexer.ts') !== null);
        expect(everything()).not.toContain('This folder is gone.');
    });
});
