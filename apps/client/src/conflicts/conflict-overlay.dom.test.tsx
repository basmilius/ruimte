import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { fingerprint } from '@adecore/merge';
import type { GitConflictResult } from '@ruimte/contracts';
import { act } from 'react';
import { fileOf } from '@/conflicts/conflict-model';
import { conflictsDialog } from '@/registry/conflicts-dialog';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText, everything } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const ATLAS = '/work/atlas';
const TREE = '/work/tree';
const CANVAS = { kind: 'canvas', id: 'canvas', name: 'Canvas', nodes: [], edges: [], texts: [], groups: [] };

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let paths: string[];

/* A file two sides changed in the same line, each side named after the checkout it is in. */
function conflictIn(cwd: string, path: string): GitConflictResult {
    return { path, kind: 'text', base: 'one\ntwo\nthree\n', ours: `one\nours in ${cwd}\nthree\n`, theirs: 'one\ntheirs\nthree\n', hash: `hash of ${cwd}` };
}

function entry(path: string): HTMLElement | null {
    return document.querySelector<HTMLElement>(`[data-conflict-path="${path}"]`);
}

function answered(path: string): boolean {
    return entry(path)?.querySelector('.text-status-idle') != null;
}

function editorText(): string {
    return [...document.querySelectorAll('.conflict-editor .cm-line')].map((line) => line.textContent).join('\n');
}

async function openConflicts(cwd: string | null): Promise<void> {
    await act(async () => conflictsDialog.set(cwd === null ? null : { cwd }));
}

/* Picks a file, walks to its conflict and takes their side. */
async function answer(path: string): Promise<void> {
    await clickOn(entry(path));
    await until(() => entry(path)!.className.includes('bg-surface-active') && editorText().includes('ours in'));
    await clickOn(document.querySelector('button[aria-label="Next conflict"]'));
    await clickOn([...document.querySelectorAll('button')].filter((button) => button.textContent === 'Take this side').at(-1) ?? null);
    await until(() => answered(path));
}

beforeEach(async () => {
    paths = ['src/a.ts'];
    machine = new FakeMachine();
    machine.answer('git.conflicts', () => ({
        operation: 'merge' as const,
        ours: 'main',
        theirs: 'feature',
        files: paths.map((path) => ({ path, kind: 'text' as const }))
    }));
    machine.answer('git.conflict', ({ cwd, path }) => conflictIn(cwd, path));
    workspace = await openFakeWorkspace(machine, { views: [CANVAS] } as never, { activeViewId: CANVAS.id, views: {} });
    page = mount();
    await page.renderApp();
});

afterEach(async () => {
    await openConflicts(null);
    await page.unmount();
    workspace.close();
});

describe('the conflicts of a checkout', () => {
    test('an answer an agent gives for one checkout never lands in the same file of another', async () => {
        let land!: () => void;
        const asked = new Promise<void>((resolve) => (land = resolve));
        const block = fileOf(conflictIn(ATLAS, 'src/a.ts')).blocks.findIndex((candidate) => candidate.kind === 'conflict');
        machine.answer('git.resolveAi', async ({ cwd, path }) => {
            await asked;
            return { blocks: [{ index: block, fingerprint: fingerprint(fileOf(conflictIn(cwd, path)).blocks[block]!), lines: ['from the agent'] }] } as never;
        });

        await openConflicts(ATLAS);
        await until(() => editorText().includes(`ours in ${ATLAS}`));
        await clickOn(buttonWithText('Ask AI for 1 file'));
        await until(() => machine.requests('git.resolveAi').length === 1);

        await openConflicts(null);
        await openConflicts(TREE);
        await until(() => editorText().includes(`ours in ${TREE}`));
        expect(buttonWithText('Ask AI for 1 file')!.disabled).toBe(false);
        await act(async () => land());
        await until(() => machine.requests('git.conflict').length >= 2);

        expect(editorText()).toContain(`ours in ${TREE}`);
        expect(everything()).not.toContain('from the agent');
        expect(answered('src/a.ts')).toBe(false);
    });

    test('answers nobody wrote yet are there again after the window closed', async () => {
        paths = ['src/a.ts', 'src/b.ts'];
        await openConflicts('/work/again');
        await until(() => entry('src/b.ts') !== null);
        await answer('src/b.ts');
        await answer('src/a.ts');

        await openConflicts(null);
        await openConflicts('/work/again');
        await until(() => answered('src/a.ts') && answered('src/b.ts'));

        expect(editorText()).toContain('theirs');
        await clickOn(buttonWithText('Mark 2 resolved'));
        await until(() => machine.requests('git.resolve').length === 2);
        expect(machine.requests('git.resolve').map(({ path, content }) => ({ path, content }))).toEqual([
            { path: 'src/a.ts', content: 'one\ntheirs\nthree\n' },
            { path: 'src/b.ts', content: 'one\ntheirs\nthree\n' }
        ]);
    });

    test('an answer is gone when the conflict it answered changed while the window was closed', async () => {
        await openConflicts('/work/moved');
        await until(() => entry('src/a.ts') !== null);
        await answer('src/a.ts');

        await openConflicts(null);
        machine.answer('git.conflict', ({ cwd, path }) => ({ ...conflictIn(cwd, path), ours: 'one\nours in a new merge\nthree\n', hash: 'moved' }));
        await openConflicts('/work/moved');
        await until(() => editorText().includes('ours in a new merge'));

        expect(answered('src/a.ts')).toBe(false);
        expect(buttonWithText('Mark resolved')!.disabled).toBe(true);
    });

    test('aborting the merge drops the answers', async () => {
        machine.answer('git.operation', () => ({ actionId: 'run', summary: 'Aborted', output: '' }));
        await openConflicts('/work/aborted');
        await until(() => entry('src/a.ts') !== null);
        await answer('src/a.ts');
        await clickOn(buttonWithText('Abort merge'));
        await until(() => conflictsDialog.get() === null);

        await openConflicts('/work/aborted');
        await until(() => editorText().includes('ours in'));
        expect(answered('src/a.ts')).toBe(false);
    });

    test('a file that cannot be read says so and leaves the list, with nothing to finish yet', async () => {
        paths = ['src/a.ts', 'src/b.ts'];
        machine.answer('git.conflict', () => Promise.reject(new Error('The machine did not answer')));
        await openConflicts(ATLAS);
        await until(() => everything().includes('The machine did not answer'));

        expect(entry('src/b.ts')).not.toBeNull();
        expect(everything()).not.toContain('No conflicts left');
        expect(everything()).toContain('2 files left');
        expect(buttonWithText('Finish merge')!.disabled).toBe(true);
    });

    test('a file that reads after all no longer says it cannot be read', async () => {
        paths = ['src/a.ts', 'src/b.ts'];
        machine.answer('git.conflict', () => Promise.reject(new Error('The machine did not answer')));
        await openConflicts(ATLAS);
        await until(() => everything().includes('The machine did not answer'));

        machine.answer('git.conflict', ({ cwd, path }) => conflictIn(cwd, path));
        await clickOn(entry('src/b.ts'));
        await until(() => editorText().includes('ours in'));
        await clickOn(entry('src/a.ts'));
        await until(() => entry('src/a.ts')!.className.includes('bg-surface-active') && editorText().includes('ours in'));

        expect(everything()).not.toContain('The machine did not answer');
    });

    test('nothing reads as resolved while the list has not come', async () => {
        machine.answer('git.conflicts', () => Promise.reject(new Error('The machine did not answer')));
        await openConflicts(ATLAS);
        await until(() => everything().includes('The machine did not answer'));

        expect(everything()).not.toContain('No conflicts left');
        expect(everything()).not.toContain('All files resolved');
    });

    test('a file refused with another conflict in it is open again, and no longer waits to be written', async () => {
        paths = ['src/a.ts', 'src/b.ts', 'src/c.ts'];
        await openConflicts(ATLAS);
        await until(() => entry('src/c.ts') !== null);
        await answer('src/b.ts');
        await answer('src/c.ts');

        machine.answer('git.resolve', () => Promise.reject(new Error('The file changed on disk')));
        machine.answer('git.conflict', ({ cwd, path }) => ({ ...conflictIn(cwd, path), ours: 'one\nours in a new merge\nthree\n', hash: 'moved' }));
        await clickOn(buttonWithText('Mark 2 resolved'));
        await until(() => machine.requests('git.resolve').length === 1 && !answered('src/b.ts'));

        expect(answered('src/c.ts')).toBe(true);
        expect(buttonWithText('Mark 2 resolved')).toBeNull();
    });
});
