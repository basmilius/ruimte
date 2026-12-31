import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeWatch } from '@adecore/agents/testing';
import type { ProjectContent } from '@ruimte/contracts';
import type { DiagramStore } from './diagram-store.ts';
import type { DrawingStore } from './drawing-store.ts';
import { projectOverlays } from './overlays.ts';
import { projectLinks, viewFileStores } from './project-file-test-helpers.ts';
import { documentPathInFolder, privatePathOf, viewFilePathOf } from './project-files.ts';
import { ProjectStore } from './project-store.ts';
import { pendingWritePathOf, PROJECT_WRITE_IO, writeProjectFiles, type ProjectWriteIO } from './project-write.ts';

let root: string;
let folder: string;
let home: string;
let projects: ProjectStore;
let drawings: DrawingStore;
let diagrams: DiagramStore;
let projectId: string;
let failAt: number;
let operations: number;
let duringWrite: (() => Promise<void>) | null;
let duringAt: number;
const content: ProjectContent = {
    name: 'repo',
    color: '#353e53',
    views: [
        { kind: 'drawing', id: 'sketch', name: 'Sketch' },
        { kind: 'diagram', id: 'flow', name: 'Flow' }
    ]
};

beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'ruimte-project-write-'));
    folder = join(root, 'repo');
    home = join(root, 'home');
    await mkdir(folder);
    failAt = 0;
    operations = 0;
    duringWrite = null;
    duringAt = 3;
    const step = async (work: () => Promise<void>): Promise<void> => {
        operations += 1;
        if (failAt === operations) {
            throw new Error('Injected write failure');
        }
        await work();
        if (operations === duringAt && duringWrite) {
            await duringWrite();
        }
    };
    const io: ProjectWriteIO = {
        write: (...args) => step(() => PROJECT_WRITE_IO.write(...args)),
        remove: (path) => step(() => PROJECT_WRITE_IO.remove(path))
    };
    ({ projects, drawings, diagrams } = viewFileStores(home, io));
    projectId = (await projects.openProject({ folder })).summary.projectId;
    await projects.save(projectId, 0, content);
    await drawings.open(projectId, 'sketch');
    await drawings.save(projectId, 'sketch', 0, {
        elements: [{ kind: 'text', id: 'text', x: 0, y: 0, w: 160, h: 40, text: 'keep my work', size: 24, stroke: 'ink', strokeWidth: 2, seed: 1 }]
    });
    await diagrams.open(projectId, 'flow');
    await diagrams.save(projectId, 'flow', 0, { meta: { title: 'keep', direction: 'right' }, nodes: [{ id: 'old', label: 'Old' }], groups: [], edges: [] });
    operations = 0;
});
afterEach(async () => {
    projects.closeAll();
    await rm(root, { recursive: true, force: true });
});

describe('durable project saves', () => {
    // A failure right after an operation is the same state as one right before the next, so only the before side runs.
    for (let stage = 1; stage <= 8; stage++) {
        test(`recovers after restarting before filesystem operation ${stage}`, async () => {
            const path = documentPathInFolder(folder);
            const drawing = await readFile(viewFilePathOf(path, 'drawing', 'sketch', []));
            const diagram = await readFile(viewFilePathOf(path, 'diagram', 'flow', []));
            failAt = stage;
            await expect(projects.save(projectId, 1, { ...content, name: 'saved' }, ['sketch', 'flow'])).rejects.toThrow('Injected');
            projects.closeAll();
            projects = new ProjectStore(home, projectLinks(), projectOverlays(home), new FakeWatch());
            const opened = await projects.openProject({ projectId });
            const landed = stage > 1;
            expect(opened.document.rev).toBe(landed ? 2 : 1);
            expect(opened.document.name).toBe(landed ? 'saved' : 'repo');
            expect(opened.document.views.map((view) => view.id)).toEqual(['sketch', 'flow']);
            expect(opened.document.shared).toEqual(landed ? ['sketch', 'flow'] : []);
            expect(await readFile(viewFilePathOf(path, 'drawing', 'sketch', opened.document.shared ?? []))).toEqual(drawing);
            expect(await readFile(viewFilePathOf(path, 'diagram', 'flow', opened.document.shared ?? []))).toEqual(diagram);
            expect(await stat(pendingWritePathOf(path)).catch(() => null)).toBeNull();
        });
    }
    test('a save that landed but did not finish takes the binding of its gone node along once recovered', async () => {
        const node = { id: 'n1', kind: 'terminal' as const, title: 'shell', x: 0, y: 0, w: 560, h: 360, machine: 'machine-b' };
        const withNode: ProjectContent = {
            ...content,
            views: [{ kind: 'canvas', id: 'main', name: 'Canvas', nodes: [node], texts: [], edges: [], layouts: [] }, ...content.views]
        };
        await projects.save(projectId, 1, withNode, ['sketch', 'flow']);
        expect(projects.remote.machineOf(projectId, 'n1')).toBe('machine-b');
        operations = 0;
        failAt = 3;
        await expect(projects.save(projectId, 2, { ...content, name: 'renamed' }, ['sketch', 'flow'])).rejects.toThrow('Injected');
        expect(projects.remote.machineOf(projectId, 'n1')).toBe('machine-b');
        projects.closeAll();
        projects = new ProjectStore(home, projectLinks(), projectOverlays(home), new FakeWatch());
        await projects.remote.load();
        const opened = await projects.openProject({ projectId });
        expect(opened.document.views.map((view) => view.id)).toEqual(['sketch', 'flow']);
        expect(projects.remote.machineOf(projectId, 'n1')).toBeNull();
    });
    test('a save of the private file alone is one write, and one that fails leaves the file as it was and nothing to recover', async () => {
        const path = documentPathInFolder(folder);
        const before = await readFile(privatePathOf(path), 'utf8');
        const renamed: ProjectContent = { ...content, views: [{ ...content.views[0]!, name: 'Renamed' }, content.views[1]!] };
        failAt = 1;
        await expect(projects.save(projectId, 1, renamed)).rejects.toThrow('Injected');
        expect(await readFile(privatePathOf(path), 'utf8')).toBe(before);
        expect(await stat(pendingWritePathOf(path)).catch(() => null)).toBeNull();

        failAt = 0;
        operations = 0;
        expect(await projects.save(projectId, 1, renamed)).toBe(2);
        expect(operations).toBe(1);
        expect((await projects.read(projectId)).views.map((view) => view.name)).toEqual(['Renamed', 'Flow']);
    });
    test('a save of one file leaves an outside edit of the other one made meanwhile', async () => {
        const path = documentPathInFolder(folder);
        const mine = await readFile(privatePathOf(path), 'utf8');
        const io: ProjectWriteIO = {
            write: async (...args) => {
                await PROJECT_WRITE_IO.write(...args);
                await writeFile(privatePathOf(path), 'edited outside');
            },
            remove: PROJECT_WRITE_IO.remove
        };
        await writeProjectFiles(path, { text: 'saved', private: mine }, [], [], io);

        expect(await readFile(path, 'utf8')).toBe('saved');
        expect(await readFile(privatePathOf(path), 'utf8')).toBe('edited outside');
    });
    test('a view relocation failure is reported and can be completed without restarting', async () => {
        failAt = 4;
        await expect(projects.save(projectId, 1, content, ['sketch', 'flow'])).rejects.toThrow('Injected');
        failAt = 0;
        await expect(projects.save(projectId, 1, content, ['sketch', 'flow'])).rejects.toMatchObject({ code: 'rev-conflict' });
        expect(await projects.revision(projectId)).toBe(2);
        expect(await projects.save(projectId, 2, content, ['sketch', 'flow'])).toBe(3);
        expect((await drawings.open(projectId, 'sketch')).elements).toHaveLength(1);
    });
    test('recovery refuses a subsequent outside edit and keeps the recovery record', async () => {
        failAt = 3;
        await expect(projects.save(projectId, 1, content, ['sketch', 'flow'])).rejects.toThrow('Injected');
        const path = documentPathInFolder(folder);
        await writeFile(path, 'outside edit');
        projects.closeAll();
        projects = new ProjectStore(home, projectLinks(), projectOverlays(home), new FakeWatch());
        const refused = await projects.openProject({ projectId }).catch((e: unknown) => e);
        // A coded error, so a tool is refused instead of failing, and it names the file that lets the save go.
        expect(refused).toMatchObject({ code: 'project-invalid' });
        expect((refused as Error).message).toContain('changed since');
        expect((refused as Error).message).toContain(pendingWritePathOf(path));
        expect(await readFile(path, 'utf8')).toBe('outside edit');
        expect(await stat(pendingWritePathOf(path))).toBeDefined();
    });

    test('a project file that changes before the first write is a conflict, and leaves nothing to recover', async () => {
        const path = documentPathInFolder(folder);
        duringAt = 1;
        duringWrite = async () => {
            const pulled = { ...(JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>), name: 'pulled' };
            await writeFile(path, JSON.stringify(pulled, null, 2));
        };
        await expect(projects.save(projectId, 1, { ...content, color: '#654321' })).rejects.toMatchObject({ code: 'rev-conflict' });
        expect(await stat(pendingWritePathOf(path)).catch(() => null)).toBeNull();

        duringWrite = null;
        expect(await projects.read(projectId)).toMatchObject({ name: 'pulled' });
        projects.closeAll();
        projects = new ProjectStore(home, projectLinks(), projectOverlays(home), new FakeWatch());
        expect((await projects.openProject({ projectId })).document.name).toBe('pulled');
    });

    test('a drawing saved while its view is being shared lands in the one file the view moved to', async () => {
        const path = documentPathInFolder(folder);
        const { promise: gate, resolve: open } = Promise.withResolvers<void>();
        const { promise: paused, resolve: pause } = Promise.withResolvers<void>();
        duringAt = 1;
        duringWrite = async () => {
            pause();
            await gate;
        };
        const sharing = projects.save(projectId, 1, content, ['sketch']);
        await paused;
        const drawing = drawings.save(projectId, 'sketch', 1, {
            elements: [{ kind: 'text', id: 'later', x: 0, y: 0, w: 160, h: 40, text: 'drawn meanwhile', size: 24, stroke: 'ink', strokeWidth: 2, seed: 2 }]
        });
        open();

        expect(await Promise.all([sharing, drawing])).toEqual([2, 2]);
        expect(await stat(viewFilePathOf(path, 'drawing', 'sketch', [])).catch(() => null)).toBeNull();
        expect(await readFile(viewFilePathOf(path, 'drawing', 'sketch', ['sketch']), 'utf8')).toContain('drawn meanwhile');
        expect(await stat(pendingWritePathOf(path)).catch(() => null)).toBeNull();
    });

    test('a view edited while the project files are written is preserved beside the recovery record', async () => {
        const path = documentPathInFolder(folder);
        const source = viewFilePathOf(path, 'drawing', 'sketch', []);
        const original = await readFile(source);
        duringWrite = () => writeFile(source, 'newer view bytes');
        await expect(projects.save(projectId, 1, content, ['sketch', 'flow'])).rejects.toThrow('changed since');
        expect(await readFile(source, 'utf8')).toBe('newer view bytes');
        const pending = JSON.parse(await readFile(pendingWritePathOf(path), 'utf8')) as { moves: Array<{ kind: string; bytes: string }> };
        expect(Buffer.from(pending.moves.find((move) => move.kind === 'drawing')!.bytes, 'base64')).toEqual(original);
    });

    test('a mutation whose write fails removes no file of the views it dropped', async () => {
        const path = documentPathInFolder(folder);
        const drawing = await readFile(viewFilePathOf(path, 'drawing', 'sketch', []));
        const diagram = await readFile(viewFilePathOf(path, 'diagram', 'flow', []));
        failAt = 1;
        await expect(projects.mutate(projectId, (current) => ({ content: { ...current, views: [] }, result: null }))).rejects.toThrow('Injected');
        expect(await readFile(viewFilePathOf(path, 'drawing', 'sketch', []))).toEqual(drawing);
        expect(await readFile(viewFilePathOf(path, 'diagram', 'flow', []))).toEqual(diagram);
    });
});
