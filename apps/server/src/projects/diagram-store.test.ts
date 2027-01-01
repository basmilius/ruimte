import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FakeWatch } from '@adecore/agents/testing';
import { fileExists } from '@adecore/utils/fs';
import { EMPTY_DIAGRAM, type DiagramContent, type DiagramNode, type ProjectContent } from '@ruimte/contracts';
import type { SessionEvent } from '../wire.ts';
import type { DiagramStore } from './diagram-store.ts';
import { viewFileStores } from './project-file-test-helpers.ts';
import { serializeDiagram } from './project-files.ts';
import type { ProjectStore } from './project-store.ts';

let root: string;
let folder: string;
let fake: FakeWatch;
let projects: ProjectStore;
let diagrams: DiagramStore;
let events: SessionEvent[];
let projectId: string;

function node(id: string, label = id): DiagramNode {
    return { id, label };
}

function graph(nodes: DiagramNode[], edges: [string, string][] = []): DiagramContent {
    return {
        meta: { title: 'Wire', direction: 'right' },
        nodes,
        groups: [],
        edges: edges.map(([from, to]) => ({ from, to }))
    };
}

function content(...diagramIds: string[]): ProjectContent {
    return {
        name: 'repo',
        color: '#123456',
        views: [
            { kind: 'canvas', id: 'main', name: 'Canvas', nodes: [], texts: [], edges: [], layouts: [] },
            { kind: 'drawing', id: 'sketch', name: 'Sketch' },
            ...diagramIds.map((id) => ({ kind: 'diagram' as const, id, name: id }))
        ]
    };
}

/* A diagram whose view is not shared sits on the private side of the folder. */
function diagramsDir(): string {
    return join(folder, '.ruimte', 'private', 'diagrams');
}

function diagramFile(viewId: string): string {
    return join(diagramsDir(), `${viewId}.json`);
}

beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'ruimte-diagrams-'));
    folder = join(root, 'repo');
    await mkdir(folder);
    ({ watch: fake, projects, diagrams } = viewFileStores(join(root, 'home')));
    events = [];
    diagrams.subscribe('c1', (event) => events.push(event));
    const opened = await projects.openProject({ folder });
    projectId = opened.summary.projectId;
    await projects.save(projectId, 0, content('view-a'));
});

afterEach(async () => {
    diagrams.closeAll();
    projects.closeAll();
    await rm(root, { recursive: true, force: true });
});

/* What every view file shares with a drawing lives in drawing-store and view-file-store; this is what a diagram adds. */
describe('DiagramStore', () => {
    test('the first save writes rev 1 with one node and one edge per line, and the rev rises', async () => {
        await diagrams.open(projectId, 'view-a');
        expect(await diagrams.save(projectId, 'view-a', 0, graph([node('a'), node('b')], [['a', 'b']]), 'c1')).toBe(1);
        const text = await readFile(diagramFile('view-a'), 'utf8');
        expect(text.split('\n').filter((line) => line.includes('"label"'))).toHaveLength(2);
        expect(text.split('\n').filter((line) => line.includes('"from"'))).toHaveLength(1);
        expect(text.endsWith('\n')).toBe(true);
        expect(JSON.parse(text)).toMatchObject({ version: 1, rev: 1, meta: { title: 'Wire' } });
        expect(await diagrams.save(projectId, 'view-a', 1, graph([node('a')]), 'c1')).toBe(2);
    });

    test('a save with an edge to an unknown id is refused by that id and writes nothing', async () => {
        await diagrams.open(projectId, 'view-a');
        const refused = diagrams.save(projectId, 'view-a', 0, graph([node('a')], [['a', 'ghost']]), 'c1');
        await expect(refused).rejects.toMatchObject({ code: 'diagram-invalid' });
        await expect(refused).rejects.toThrow('"ghost"');
        expect(await fileExists(diagramFile('view-a'))).toBe(false);
    });

    test('an outside write the platform reports without a name is taken in for every open diagram', async () => {
        await diagrams.open(projectId, 'view-a');
        await writeFile(diagramFile('view-a'), serializeDiagram({ version: 1, rev: 7, ...graph([node('z', 'Zed')]) }));
        fake.on(diagramsDir()).emit(null);
        await fake.settle();
        expect(events).toEqual([
            { event: 'diagram.changed', payload: { projectId, viewId: 'view-a', document: { version: 1, rev: 7, ...graph([node('z', 'Zed')]) } } }
        ]);
    });

    test('a project opened again hears a diagram folder that was removed and made anew, and what changed in it meanwhile', async () => {
        await diagrams.open(projectId, 'view-a');
        const deaf = fake.on(diagramsDir());
        await rm(diagramsDir(), { recursive: true });
        await mkdir(diagramsDir());
        await writeFile(diagramFile('view-a'), serializeDiagram({ version: 1, rev: 2, ...graph([node('b')]) }));

        await projects.openProject({ projectId });
        await fake.settle();

        expect(deaf.closed).toBe(true);
        expect(events).toMatchObject([{ event: 'diagram.changed', payload: { viewId: 'view-a', document: { rev: 2 } } }]);

        await writeFile(diagramFile('view-a'), serializeDiagram({ version: 1, rev: 3, ...graph([node('c')]) }));
        fake.on(diagramsDir()).emit('view-a.json');
        await fake.settle();

        expect(events.at(-1)).toMatchObject({ payload: { document: { rev: 3 } } });
    });

    test('a file that breaks a rule of a diagram is refused on open and stays where it is', async () => {
        await mkdir(diagramsDir(), { recursive: true });
        await writeFile(diagramFile('view-a'), serializeDiagram({ version: 1, rev: 1, ...graph([node('a')], [['a', 'nowhere']]) }));
        await expect(diagrams.open(projectId, 'view-a')).rejects.toThrow('"nowhere"');
        expect(await fileExists(diagramFile('view-a'))).toBe(true);
    });
});

describe('DiagramStore.write', () => {
    test('writes a diagram of a project nobody has open, and keeps nothing open after', async () => {
        projects.release(projectId);
        expect(projects.openProjectIds()).toEqual([]);
        expect(fake.watchers.filter((watcher) => !watcher.closed)).toEqual([]);
        expect(await diagrams.write(projectId, 'view-a', graph([node('a'), node('b')], [['a', 'b']]))).toBe(1);
        expect(projects.openProjectIds()).toEqual([]);
        expect(fake.watchers.filter((watcher) => !watcher.closed)).toEqual([]);
        expect(await diagrams.write(projectId, 'view-a', graph([node('a')]))).toBe(2);
        expect(projects.openProjectIds()).toEqual([]);
        expect(fake.watchers.filter((watcher) => !watcher.closed)).toEqual([]);
        expect(fake.pending).toBe(0);
        expect(JSON.parse(await readFile(diagramFile('view-a'), 'utf8'))).toMatchObject({ rev: 2, nodes: [{ id: 'a' }] });
        expect(events.map((event) => event.event)).toEqual(['diagram.changed', 'diagram.changed']);

        // Opening the project again finds the file where the write left it.
        await projects.openProject({ projectId });
        expect(await diagrams.open(projectId, 'view-a')).toMatchObject({ rev: 2 });
    });

    test('a released shared diagram keeps its file and revision for agent reads and writes', async () => {
        await diagrams.open(projectId, 'view-a');
        await diagrams.save(projectId, 'view-a', 0, graph([node('old')]), 'c1');
        await projects.save(projectId, 1, content('view-a'), ['view-a']);
        projects.release(projectId);
        expect((await diagrams.read(projectId, 'view-a'))?.nodes.map((each) => each.id)).toEqual(['old']);
        expect(await diagrams.write(projectId, 'view-a', graph([node('new')]))).toBe(2);
        expect(await fileExists(diagramFile('view-a'))).toBe(false);
        await projects.openProject({ projectId });
        expect((await diagrams.open(projectId, 'view-a')).nodes.map((each) => each.id)).toEqual(['new']);
    });

    test('a write to a diagram a client has open moves its rev along and the watcher stays quiet', async () => {
        await diagrams.open(projectId, 'view-a');
        await diagrams.save(projectId, 'view-a', 0, graph([node('a')]), 'c1');
        expect(await diagrams.write(projectId, 'view-a', graph([node('b')]))).toBe(2);
        fake.on(diagramsDir()).emit('view-a.json');
        await fake.settle();
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({ event: 'diagram.changed', payload: { viewId: 'view-a', document: { rev: 2 } } });
        await expect(diagrams.save(projectId, 'view-a', 1, graph([]), 'c1')).rejects.toMatchObject({ code: 'rev-conflict' });
        expect(await diagrams.save(projectId, 'view-a', 2, graph([]), 'c1')).toBe(3);
    });

    test('a write on a rev the diagram moved on from is refused, and leaves what is there', async () => {
        projects.release(projectId);
        expect(await diagrams.write(projectId, 'view-a', graph([node('a')]), 0)).toBe(1);
        expect(await diagrams.write(projectId, 'view-a', graph([node('b')]), 1)).toBe(2);
        await expect(diagrams.write(projectId, 'view-a', graph([node('c')]), 1)).rejects.toMatchObject({ code: 'rev-conflict' });
        expect(await diagrams.read(projectId, 'view-a')).toMatchObject({ rev: 2, nodes: [{ id: 'b' }] });
    });

    test('an unknown id, a view that is not a diagram, a project nobody knows and a file that is not a diagram are refused', async () => {
        projects.release(projectId);
        await expect(diagrams.write(projectId, 'view-a', graph([node('a')], [['ghost', 'a']]))).rejects.toThrow('"ghost"');
        await expect(diagrams.write(projectId, 'sketch', graph([]))).rejects.toMatchObject({ code: 'diagram-not-found' });
        await expect(diagrams.write('nope', 'view-a', graph([]))).rejects.toMatchObject({ code: 'project-not-found' });

        await mkdir(diagramsDir(), { recursive: true });
        await writeFile(diagramFile('view-a'), JSON.stringify({ mine: true }));
        await expect(diagrams.write(projectId, 'view-a', graph([]))).rejects.toMatchObject({ code: 'diagram-invalid' });
        expect(JSON.parse(await readFile(diagramFile('view-a'), 'utf8'))).toEqual({ mine: true });
        expect(events).toEqual([]);
    });

    test('a view an agent adds to a released project is one it can fill right away', async () => {
        projects.release(projectId);
        await projects.mutate(projectId, (current) => ({
            content: { ...current, views: [...current.views, { kind: 'diagram', id: 'view-new', name: 'Fresh', createdBy: 'term-1' }] },
            result: null
        }));
        expect(await diagrams.write(projectId, 'view-new', graph([node('a')]))).toBe(1);
    });
});

describe('DiagramStore.read', () => {
    test('reads a diagram of a released project, empty before anyone wrote it, and null for what is no diagram', async () => {
        projects.release(projectId);
        expect(await diagrams.read(projectId, 'view-a')).toEqual(EMPTY_DIAGRAM);
        await diagrams.write(projectId, 'view-a', graph([node('a')]));
        expect(await diagrams.read(projectId, 'view-a')).toMatchObject({ rev: 1, nodes: [{ id: 'a' }] });
        expect(await diagrams.read(projectId, 'sketch')).toBeNull();
        expect(await diagrams.read('nope', 'view-a')).toBeNull();
    });

    test('a broken file reads as null and stays where it is', async () => {
        await mkdir(diagramsDir(), { recursive: true });
        await writeFile(diagramFile('view-a'), '{ not json');
        expect(await diagrams.read(projectId, 'view-a')).toBeNull();
        expect(await readFile(diagramFile('view-a'), 'utf8')).toBe('{ not json');
    });
});
