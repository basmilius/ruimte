import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { ActionRefusal, ActionRegistry, MAX_TITLE_LENGTH, type ActionInput, type ActionOutput } from '@ruimte/actions';
import type { ProjectCanvasView, ProjectDocument, ProjectView } from '@ruimte/contracts';
import { ignoreRefusal, performIn, PERSON_ACTION_CALL, VOICE_ACTION_CALL } from '@/action-port/perform';
import { createNodeAction, selectAllAction, toggleFlagAction } from '@/action-port/person-actions';
import { visibleRect } from '@/canvas-model/math';
import { liesWithin } from '@/canvas/place-node';
import type { WholeChange, WholeSaveBlock, WholeSaveOutcome } from '@/clients/project/project-client';
import { viewIdsIn } from '@/layout/split';
import { createCanvasStore, defaultCanvases } from '@/state/canvas';
import { HISTORY_LIMIT } from '@/state/canvas-model';
import { defaultDiagrams } from '@/state/diagram';
import { useDocument } from '@/state/document';
import { defaultDrawings } from '@/state/drawing';
import { useFiles } from '@/state/files';
import { useProject } from '@/state/project';
import { clientActions } from '../../testing/client-actions';
import { fakeProvider } from '../../testing/fake-provider';
import { emptyCanvas, projectSummary } from '../../testing/project-fixtures';
import { completed, confirmed, expectQuestion, expectUndoable } from './action-support';
import { createClientActionRegistry } from './client-actions';

const PROJECT = projectSummary('atlas', 'Atlas', '/repo');

const main = emptyCanvas();

const claude = fakeProvider('claude', 'Claude Code');
const codex = fakeProvider('codex', 'Codex', { installed: false });

function createView(
    registry: ActionRegistry<void>,
    input: Partial<ActionInput<'view.create'>> & Pick<ActionInput<'view.create'>, 'kind'>,
    call = PERSON_ACTION_CALL
) {
    return registry.execute('view.create', { name: null, url: null, command: null, path: null, provider: null, ...input }, call);
}

function createNode(
    registry: ActionRegistry<void>,
    input: Partial<ActionInput<'node.create'>> & Pick<ActionInput<'node.create'>, 'kind'>,
    call = VOICE_ACTION_CALL
) {
    return registry.execute(
        'node.create',
        { viewId: 'main', title: null, content: null, url: null, command: null, path: null, provider: null, at: null, ...input },
        call
    );
}

function placeView(input: Partial<ActionInput<'split.placeView'>>, call = PERSON_ACTION_CALL) {
    return clientActions.execute('split.placeView', { viewId: null, paths: null, cellViewId: null, zone: 'right', tabGap: null, ...input }, call);
}

function canvas() {
    return defaultCanvases.of('main').getState();
}

/* The project file as a move between canvases sees it: every save lands unless the test says what the machine answers. */
function fakeSaving(answer: (change: WholeChange) => WholeSaveOutcome = () => ({ status: 'saved' })) {
    const saving = {
        flushes: 0,
        saves: 0,
        block: null as WholeSaveBlock | null,
        flush: async () => {
            saving.flushes += 1;
        },
        wholeSaveBlock: () => saving.block,
        saveWhole: async (change: WholeChange): Promise<WholeSaveOutcome> => {
            saving.saves += 1;
            const outcome = answer(change);
            // The client takes a change back itself whenever it did not land.
            if (outcome.status === 'conflict' || outcome.status === 'refused' || outcome.status === 'offline') {
                change.undo();
            }
            return outcome;
        }
    };
    return saving;
}

const document: ProjectDocument = {
    version: 3,
    rev: 1,
    name: 'Atlas',
    color: '#000',
    views: [main, { kind: 'canvas', id: 'release', name: 'Release', nodes: [], texts: [], edges: [], layouts: [] }]
};

beforeEach(() => {
    useFiles.setState({ tabs: [], unsubmitted: {} });
    useDocument.getState().load(document, { activeViewId: 'main', views: {} });
    defaultCanvases.of('main').getState().loadView(main, null);
    defaultCanvases.focus('main');
});

afterEach(() => {
    useDocument.getState().load(null, null);
    defaultCanvases.release('main');
    defaultCanvases.focus(null);
});

describe('client actions', () => {
    test('clearing asks before deleting the conversation and keeps the chat view', async () => {
        const chatId = useDocument.getState().addStandaloneView({ kind: 'chat', name: 'Research', node: {} })!;
        const cleared: string[] = [];
        const registry = createClientActionRegistry(useDocument, {
            clearChat: async (id) => {
                cleared.push(id);
            }
        });
        const requested = await registry.execute('chat.clear', { chatId }, VOICE_ACTION_CALL);
        expectQuestion(requested);
        expect(cleared).toEqual([]);
        expect(requested.confirmation.consequences.join(' ')).toContain('current turn');
        const result = await confirmed(registry, requested);
        expect(result).toMatchObject({ status: 'completed', output: { chatId, chat: 'Research' } });
        expect(cleared).toEqual([chatId]);
        expect(useDocument.getState().views.some((view) => view.id === chatId)).toBe(true);
        expect('undoToken' in result).toBe(false);
    });

    test('a person clears a chat no view holds, such as the one of Home', async () => {
        const cleared: string[] = [];
        const registry = createClientActionRegistry(useDocument, {
            clearChat: async (id) => {
                cleared.push(id);
            }
        });
        expect((await registry.execute('chat.clear', { chatId: 'home-chat' }, PERSON_ACTION_CALL)).status).toBe('completed');
        expect(cleared).toEqual(['home-chat']);
    });

    test('only a person sends to a chat no view holds, such as the run of a routine', async () => {
        const sent: string[] = [];
        const registry = createClientActionRegistry(useDocument, {
            sendChat: async (id) => {
                sent.push(id);
                return { queued: false };
            }
        });
        const input = { chatId: 'run-chat', prompt: 'Go on' };

        for (const call of [VOICE_ACTION_CALL, { actor: { kind: 'automation', id: 'routine' }, context: undefined } as const]) {
            expect(await registry.execute('chat.send', input, call)).toMatchObject({ error: { code: 'unknown-chat' } });
        }
        for (const call of [
            { actor: { kind: 'agent', id: 'lead' }, context: undefined },
            { actor: { kind: 'extension', id: 'acme.pack' }, context: undefined }
        ] as const) {
            expect(await registry.execute('chat.send', input, call)).toMatchObject({ error: { code: 'forbidden-action' } });
        }
        expect(sent).toEqual([]);

        expect((await registry.execute('chat.send', input, PERSON_ACTION_CALL)).status).toBe('completed');
        expect(sent).toEqual(['run-chat']);
    });

    test('a missing chat or a daemon failure never reports a successful clear', async () => {
        const registry = createClientActionRegistry(useDocument, {
            clearChat: async () => {
                throw new Error('offline');
            }
        });
        expect((await registry.execute('chat.clear', { chatId: 'missing' }, VOICE_ACTION_CALL)).status).toBe('failed');
        const chatId = useDocument.getState().addStandaloneView({ kind: 'chat', name: 'Research', node: {} })!;
        const result = await registry.execute('chat.clear', { chatId }, VOICE_ACTION_CALL);
        expectQuestion(result);
        expect((await confirmed(registry, result)).status).toBe('failed');
    });

    test('the same focus action serves a person and Voice and carries its own undo', async () => {
        expect(await clientActions.execute('view.focus', { viewId: 'release' }, PERSON_ACTION_CALL)).toMatchObject({
            status: 'completed',
            output: { view: 'Release', changed: true }
        });
        const result = await clientActions.execute('view.focus', { viewId: 'main' }, VOICE_ACTION_CALL);
        expect(result).toMatchObject({ status: 'completed', output: { view: 'Main', changed: true } });
        expect(useDocument.getState().activeViewId).toBe('main');
        expectUndoable(result);
        await clientActions.undo(result.undoToken, VOICE_ACTION_CALL);
        expect(useDocument.getState().activeViewId).toBe('release');
    });

    test('rename reports the shared change and restores the previous source on undo', async () => {
        const result = await clientActions.execute('view.rename', { viewId: 'release', name: 'Launch' }, VOICE_ACTION_CALL);
        expect(result).toMatchObject({
            status: 'completed',
            output: { previousName: 'Release', name: 'Launch', changed: true }
        });
        expect(useDocument.getState().views[1]).toMatchObject({ name: 'Launch', titleSource: 'user' });
        expectUndoable(result);
        await clientActions.undo(result.undoToken, VOICE_ACTION_CALL);
        const restored = useDocument.getState().views[1]!;
        expect(restored).toMatchObject({ name: 'Release' });
        expect('titleSource' in restored ? restored.titleSource : undefined).toBeUndefined();
    });

    test('claiming an unchanged automatic name is still a shared rename', async () => {
        useDocument.getState().renameView('release', 'Release', 'auto');
        const result = await clientActions.execute('view.rename', { viewId: 'release', name: 'Release' }, PERSON_ACTION_CALL);
        expect(result).toMatchObject({ status: 'completed', output: { changed: true } });
        expect(useDocument.getState().views[1]).toMatchObject({ titleSource: 'user' });
        expectUndoable(result);
        await clientActions.undo(result.undoToken, PERSON_ACTION_CALL);
        expect(useDocument.getState().views[1]).toMatchObject({ titleSource: 'auto' });
    });

    test('rename undo refuses to overwrite a newer name', async () => {
        const result = await clientActions.execute('view.rename', { viewId: 'release', name: 'Launch' }, PERSON_ACTION_CALL);
        expectUndoable(result);
        useDocument.getState().renameView('release', 'Shipped');
        expect(await clientActions.undo(result.undoToken, PERSON_ACTION_CALL)).toMatchObject({ status: 'failed', error: { code: 'stale-undo' } });
        expect(useDocument.getState().views[1]).toMatchObject({ name: 'Shipped' });
    });

    test('creates a note in free space and safely undoes that exact canvas step', async () => {
        const result = await createNode(clientActions, { kind: 'note', content: 'Fleur morgen mijn iPhone laten zien' });
        expect(result).toMatchObject({
            status: 'completed',
            output: { viewId: 'main', kind: 'note', node: 'Fleur morgen mijn iPhone laten zien' }
        });
        expectUndoable(result);
        expect(defaultCanvases.of('main').getState().nodes[result.output.nodeId]).toMatchObject({ body: 'Fleur morgen mijn iPhone laten zien' });
        expect(await clientActions.undo(result.undoToken, VOICE_ACTION_CALL)).toMatchObject({ status: 'completed' });
        expect(defaultCanvases.of('main').getState().nodes[result.output.nodeId]).toBeUndefined();
    });

    test('refuses a late canvas undo instead of undoing somebody else’s change', async () => {
        const result = await createNode(clientActions, { kind: 'note', title: 'First', content: 'First' });
        expectUndoable(result);
        defaultCanvases.of('main').getState().addNode('note', { x: 500, y: 500 }, { title: 'Newer' });
        expect(await clientActions.undo(result.undoToken, VOICE_ACTION_CALL)).toMatchObject({ status: 'failed', error: { code: 'stale-undo' } });
        expect(Object.values(defaultCanvases.of('main').getState().nodes).map((node) => node.title)).toEqual(['First', 'Newer']);
    });

    test('undoes the exact step of an action on a canvas whose history is full, also once another writer changed it', async () => {
        const store = defaultCanvases.of('main');

        for (let i = 0; i < HISTORY_LIMIT; i++) {
            store.getState().addNode('note', { x: i * 400, y: 0 }, { title: `Note ${i}` });
        }

        const added = await createNode(clientActions, { kind: 'note', title: 'Fresh', content: 'Fresh' });
        expectUndoable(added);
        const colored = await clientActions.execute('node.setColor', { viewId: 'main', nodeId: added.output.nodeId, color: 'green' }, PERSON_ACTION_CALL);
        expectUndoable(colored);
        expect(await clientActions.undo(colored.undoToken, PERSON_ACTION_CALL)).toMatchObject({ status: 'completed' });

        const from = store.getState().order[0]!;
        const linked = await clientActions.execute('link.create', { viewId: 'main', from, to: store.getState().order.slice(1, 3) }, PERSON_ACTION_CALL);
        expectUndoable(linked);
        expect(await clientActions.undo(linked.undoToken, PERSON_ACTION_CALL)).toMatchObject({ status: 'completed' });
        expect(store.getState().edges).toEqual([]);

        const theirs = { id: 'theirs', kind: 'note' as const, title: 'Theirs', x: 0, y: 900, w: 200, h: 100 };
        store.getState().applyExternal({
            nodes: [theirs],
            texts: [],
            edges: [],
            order: [...store.getState().order, theirs.id],
            layouts: null,
            removed: { nodes: [], texts: [], edges: [] }
        });

        const text = await clientActions.execute('canvasText.create', { viewId: 'main', text: 'Heading', at: null }, VOICE_ACTION_CALL);
        expectUndoable(text);
        store.getState().applyExternal({
            nodes: [],
            texts: [],
            edges: [],
            order: store.getState().order,
            layouts: null,
            removed: { nodes: [theirs.id], texts: [], edges: [] }
        });
        expect(await clientActions.undo(text.undoToken, VOICE_ACTION_CALL)).toMatchObject({ status: 'completed' });
        expect(store.getState().texts).toEqual({});
        expect(store.getState().nodes[added.output.nodeId]).toBeDefined();
    });

    test('refuses an undo whose own step a person already took back and replaced with another', async () => {
        const store = defaultCanvases.of('main');
        const nodeId = store.getState().addNode('note', { x: 0, y: 0 }, { title: 'Kept' })!;
        const deleted = await clientActions.execute('node.delete', { viewId: 'main', nodeIds: [nodeId] }, VOICE_ACTION_CALL);
        const result = await confirmed(clientActions, deleted);
        expectUndoable(result);
        store.getState().undo();
        store.getState().addText({ x: 900, y: 900 });
        expect(await clientActions.undo(result.undoToken, VOICE_ACTION_CALL)).toMatchObject({ status: 'failed', error: { code: 'stale-undo' } });
        expect(Object.keys(store.getState().texts)).toHaveLength(1);
    });

    test('names a new view like the view menu does, and an explicit name wins', async () => {
        const create = async (kind: 'canvas' | 'terminal', name: string | null = null) => {
            const result = await createView(clientActions, { kind, name });
            return result.status === 'completed' ? result.output.view : null;
        };
        expect(await create('canvas')).toBe('Canvas');
        expect(await create('canvas')).toBe('Canvas 2');
        expect(await create('terminal')).toBe('Terminal');
        expect(await create('canvas', 'Launch')).toBe('Launch');
    });

    test('undoes and redoes a drawing on screen, and says when there was nothing to redo', async () => {
        const viewId = useDocument.getState().addDrawingView('Sketch')!;
        useDocument.getState().showView(viewId);
        const drawing = defaultDrawings.of(viewId);
        drawing
            .getState()
            .load(
                viewId,
                { version: 1, rev: 1, elements: [{ kind: 'rect', id: 'a', x: 0, y: 0, w: 100, h: 60, stroke: 'ink', strokeWidth: 2, seed: 1 }] },
                null
            );
        defaultDrawings.focus(viewId);
        drawing.getState().replaceElements([]);
        expect(await clientActions.execute('history.undo', { viewId }, PERSON_ACTION_CALL)).toMatchObject({
            status: 'completed',
            output: { view: 'Sketch', changed: true }
        });
        expect(drawing.getState().elements.map((element) => element.id)).toEqual(['a']);
        expect(await clientActions.execute('history.redo', { viewId }, PERSON_ACTION_CALL)).toMatchObject({ status: 'completed', output: { changed: true } });
        expect(drawing.getState().elements).toEqual([]);
        expect(await clientActions.execute('history.redo', { viewId }, PERSON_ACTION_CALL)).toMatchObject({ status: 'completed', output: { changed: false } });
        defaultDrawings.release(viewId);
    });

    test('arranging a group is one undo that restores every position, and a refusal moves nothing', async () => {
        const store = defaultCanvases.of('main');
        const member = (id: string, x: number, y: number) => ({ id, kind: 'note' as const, title: id, x, y, w: 200, h: 100 });
        store.setState({
            nodes: {
                g: { id: 'g', kind: 'group', title: 'g', x: 0, y: 0, w: 800, h: 600 },
                a: member('a', 300, 300),
                b: member('b', 40, 60),
                c: member('c', 500, 40)
            },
            order: ['g', 'a', 'b', 'c'],
            texts: {},
            past: [],
            future: []
        });

        // A full history keeps its length, and the arrangement still counts as a change.
        for (let i = 0; i < HISTORY_LIMIT; i++) {
            store.getState().setNodeColor('c', i % 2 === 0 ? 'green' : 'blue');
        }

        const before = structuredClone(store.getState().nodes);
        const result = await clientActions.execute('group.arrange', { viewId: 'main', groupId: 'g' }, PERSON_ACTION_CALL);
        expect(result).toMatchObject({ status: 'completed', output: { groupId: 'g', changed: true } });
        expect(store.getState().nodes).not.toEqual(before);
        expectUndoable(result);
        expect(await clientActions.undo(result.undoToken, PERSON_ACTION_CALL)).toMatchObject({ status: 'completed' });
        expect(store.getState().nodes).toEqual(before);

        store.getState().toggleCollapse('g');
        expect(await clientActions.execute('group.arrange', { viewId: 'main', groupId: 'g' }, PERSON_ACTION_CALL)).toMatchObject({
            status: 'failed',
            error: { code: 'arrange-refused', message: 'Expand the group first.' }
        });
    });

    test('fits a drawing on screen, not the canvas behind it', async () => {
        const viewId = useDocument.getState().addDrawingView('Sketch')!;
        useDocument.getState().showView(viewId);
        const drawing = defaultDrawings.of(viewId);
        drawing
            .getState()
            .load(
                viewId,
                { version: 1, rev: 1, elements: [{ kind: 'rect', id: 'a', x: 2000, y: 1500, w: 100, h: 60, stroke: 'ink', strokeWidth: 2, seed: 1 }] },
                null
            );
        defaultDrawings.focus(viewId);
        drawing.getState().setViewport({ w: 1000, h: 800 });
        drawing.getState().setCamera({ x: 0, y: 0, zoom: 1 });
        const canvasCamera = defaultCanvases.of('main').getState().camera;
        expect(await clientActions.execute('canvas.fit', { viewId }, PERSON_ACTION_CALL)).toMatchObject({ status: 'completed', output: { view: 'Sketch' } });
        expect(drawing.getState().camera).not.toEqual({ x: 0, y: 0, zoom: 1 });
        expect(defaultCanvases.of('main').getState().camera).toEqual(canvasCamera);
        defaultDrawings.release(viewId);
    });

    test('undoes a diagram on screen and refuses one that is not', async () => {
        const viewId = useDocument.getState().addDiagramView('Flow')!;
        useDocument.getState().showView(viewId);
        const diagram = defaultDiagrams.of(viewId);
        diagram
            .getState()
            .load(viewId, { version: 1, rev: 1, meta: { title: '', direction: 'right' }, nodes: [{ id: 'a', label: 'Client' }], groups: [], edges: [] }, null);
        defaultDiagrams.focus(viewId);
        diagram.getState().replaceContent({ ...diagram.getState().content, nodes: [{ id: 'a', label: 'Browser' }] });
        expect(await clientActions.execute('history.undo', { viewId: 'main' }, PERSON_ACTION_CALL)).toMatchObject({
            status: 'failed',
            error: { code: 'inactive-view' }
        });
        expect(await clientActions.execute('history.undo', { viewId }, PERSON_ACTION_CALL)).toMatchObject({ status: 'completed', output: { changed: true } });
        expect(diagram.getState().content.nodes[0]).toMatchObject({ label: 'Client' });
        defaultDiagrams.release(viewId);
    });

    describe('a view in another cell', () => {
        /* Main stays on screen on the left while the focus moves to Release beside it. */
        const splitToRelease = () => {
            useDocument.getState().splitFocused('right', 'release');
            expect(useDocument.getState().activeViewId).toBe('release');
            expect(defaultCanvases.peek('main')).not.toBeNull();
        };

        test('an action reaches a canvas on screen in a cell without the focus', async () => {
            splitToRelease();
            const result = await createNode(clientActions, { kind: 'note', title: 'Beside' });
            expect(result).toMatchObject({ status: 'completed', output: { viewId: 'main', view: 'Main', node: 'Beside' } });
            expectUndoable(result);
            expect(canvas().nodes[result.output.nodeId]).toMatchObject({ title: 'Beside' });
            expect(Object.keys(defaultCanvases.of('release').getState().nodes)).toEqual([]);
            expect(await clientActions.undo(result.undoToken, VOICE_ACTION_CALL)).toMatchObject({ status: 'completed' });
            expect(canvas().nodes[result.output.nodeId]).toBeUndefined();
        });

        test('fitting a canvas beside the focus moves its camera and leaves the focused one alone', async () => {
            splitToRelease();
            canvas().addNode('note', { x: 3000, y: 2000 });
            canvas().setViewport({ w: 1000, h: 800 });
            canvas().setCamera({ x: 0, y: 0, zoom: 1 });
            const focused = defaultCanvases.of('release').getState().camera;
            expect(await clientActions.execute('canvas.fit', { viewId: 'main' }, VOICE_ACTION_CALL)).toMatchObject({ status: 'completed' });
            expect(canvas().camera).not.toEqual({ x: 0, y: 0, zoom: 1 });
            expect(defaultCanvases.of('release').getState().camera).toEqual(focused);
        });

        test('a view that is on no cell at all is still refused', async () => {
            expect(await createNode(clientActions, { viewId: 'release', kind: 'note' })).toMatchObject({
                status: 'failed',
                error: { code: 'inactive-canvas' }
            });
            expect(await clientActions.execute('canvas.fit', { viewId: 'release' }, VOICE_ACTION_CALL)).toMatchObject({
                status: 'failed',
                error: { code: 'inactive-view' }
            });
        });

        test('a rename that lands after the focus moved to another cell keeps the new name, with one undo', async () => {
            const nodeId = canvas().addNode('note', { x: 0, y: 0 }, { title: 'Draft' })!;
            // The press in the other cell comes before the blur that ends the rename.
            splitToRelease();
            const result = await clientActions.execute('node.rename', { viewId: 'main', nodeId, name: 'Plan' }, PERSON_ACTION_CALL);
            expect(result).toMatchObject({ status: 'completed', output: { previousName: 'Draft', name: 'Plan', changed: true } });
            expect(canvas().nodes[nodeId]).toMatchObject({ title: 'Plan', titleSource: 'user' });
            expectUndoable(result);
            expect(await clientActions.undo(result.undoToken, PERSON_ACTION_CALL)).toMatchObject({ status: 'completed' });
            expect(canvas().nodes[nodeId]?.title).toBe('Draft');
            expect(await clientActions.undo(result.undoToken, PERSON_ACTION_CALL)).toMatchObject({ status: 'failed', error: { code: 'unknown-undo' } });
        });
    });

    describe('a canvas on no cell', () => {
        const release: ProjectCanvasView = {
            kind: 'canvas',
            id: 'release',
            name: 'Release',
            nodes: [{ id: 'helper', kind: 'chat', title: 'Helper', titleSource: 'auto', x: 0, y: 0, w: 400, h: 300 }],
            texts: [],
            edges: [],
            layouts: []
        };
        const stored = () => {
            const view = useDocument.getState().views.find((candidate) => candidate.id === 'release');
            return view?.kind === 'canvas' ? view.nodes[0] : undefined;
        };

        beforeEach(() => {
            useDocument.getState().load({ ...document, views: [main, release] }, { activeViewId: 'main', views: {} });
        });

        test('a rename is written into the stored view, and undo gives back the name and who gave it', async () => {
            const edits = useDocument.getState().edits;
            const result = await clientActions.execute('node.rename', { viewId: 'release', nodeId: 'helper', name: 'Reviewer' }, PERSON_ACTION_CALL);
            expect(result).toMatchObject({ status: 'completed', output: { previousName: 'Helper', name: 'Reviewer', changed: true } });
            expect(stored()).toMatchObject({ title: 'Reviewer', titleSource: 'user' });
            expect(useDocument.getState().edits).toBe(edits + 1);
            expect(defaultCanvases.peek('release')).toBeNull();
            expectUndoable(result);
            expect(await clientActions.undo(result.undoToken, PERSON_ACTION_CALL)).toMatchObject({ status: 'completed' });
            expect(stored()).toMatchObject({ title: 'Helper', titleSource: 'auto' });
        });

        test('undo refuses once the stored node carries another name', async () => {
            const result = await clientActions.execute('node.rename', { viewId: 'release', nodeId: 'helper', name: 'Reviewer' }, PERSON_ACTION_CALL);
            expectUndoable(result);
            useDocument.getState().renameNodeOnView('release', 'helper', 'Critic');
            expect(await clientActions.undo(result.undoToken, PERSON_ACTION_CALL)).toMatchObject({ status: 'failed', error: { code: 'stale-undo' } });
            expect(stored()).toMatchObject({ title: 'Critic', titleSource: 'user' });
        });

        test('a rename to the name it already has claims no edit', async () => {
            await clientActions.execute('node.rename', { viewId: 'release', nodeId: 'helper', name: 'Reviewer' }, PERSON_ACTION_CALL);
            const edits = useDocument.getState().edits;
            const again = await clientActions.execute('node.rename', { viewId: 'release', nodeId: 'helper', name: 'Reviewer' }, PERSON_ACTION_CALL);
            expect(again).toMatchObject({ status: 'completed', output: { changed: false } });
            expect(useDocument.getState().edits).toBe(edits);
        });

        test('what needs a camera or a selection is still refused', async () => {
            expect(await clientActions.execute('node.focus', { viewId: 'release', nodeId: 'helper' }, VOICE_ACTION_CALL)).toMatchObject({
                status: 'failed',
                error: { code: 'inactive-canvas' }
            });
            expect(await clientActions.execute('canvas.select', { viewId: 'release', nodeIds: ['helper'] }, VOICE_ACTION_CALL)).toMatchObject({
                status: 'failed',
                error: { code: 'inactive-canvas' }
            });
        });
    });

    describe('making views', () => {
        const registry = () => createClientActionRegistry(useDocument, { providers: () => [claude, codex] });

        test('a separator and a subheader go in the list without opening, and a file view opens on its path', async () => {
            expect(await createView(registry(), { kind: 'separator' })).toMatchObject({ status: 'completed', output: { kind: 'separator' } });
            expect(await createView(registry(), { kind: 'subheader' })).toMatchObject({ status: 'completed', output: { view: 'Section', kind: 'subheader' } });
            expect(useDocument.getState().activeViewId).toBe('main');
            const file = completed(await createView(registry(), { kind: 'file', path: 'docs/notes.md' }));
            expect(file.output.view).toBe('notes.md');
            expect(useDocument.getState().views.find((view) => view.id === file.output.viewId)).toMatchObject({ kind: 'file', path: 'docs/notes.md' });
            expect(useDocument.getState().activeViewId).toBe(file.output.viewId);
            expect(await createView(registry(), { kind: 'file' })).toMatchObject({ status: 'failed', error: { code: 'missing-path' } });
        });

        test('a database view opens on its table, is named after it, and needs a connection, a schema and a table', async () => {
            const made = completed(
                await createView(registry(), { kind: 'database', connection: 'shop', schema: 'shop', table: 'orders', where: "status = 'open'" })
            );
            expect(made.output.view).toBe("orders (status = 'open')");
            expect(useDocument.getState().views.find((view) => view.id === made.output.viewId)).toMatchObject({
                kind: 'database',
                connectionId: 'shop',
                schema: 'shop',
                table: 'orders',
                mode: 'data',
                where: "status = 'open'"
            });
            expect(useDocument.getState().activeViewId).toBe(made.output.viewId);
            expect(await createView(registry(), { kind: 'database', connection: 'shop' })).toMatchObject({
                status: 'failed',
                error: { code: 'missing-table' }
            });
        });

        test('an agent view runs the CLI it names, and only one this machine has', async () => {
            const chat = completed(await createView(registry(), { kind: 'chat', provider: 'claude' }));
            expect(useDocument.getState().views.find((view) => view.id === chat.output.viewId)).toMatchObject({
                kind: 'chat',
                name: 'Claude Code',
                node: { provider: 'claude', providerFixed: true }
            });
            expect(await createView(registry(), { kind: 'terminal', provider: 'codex' })).toMatchObject({ error: { code: 'unknown-provider' } });
            expect(await createView(registry(), { kind: 'canvas', provider: 'claude' })).toMatchObject({ error: { code: 'invalid-provider' } });
            expect(await createView(registry(), { kind: 'terminal', provider: 'claude', command: 'ls' })).toMatchObject({
                error: { code: 'invalid-provider' }
            });
        });

        test('a name longer than a title is refused before anything is made, and one at the limit is not', async () => {
            const long = 'x'.repeat(MAX_TITLE_LENGTH + 1);
            expect(await createView(registry(), { kind: 'canvas', name: long })).toMatchObject({ error: { code: 'invalid-input' } });
            expect(await clientActions.execute('view.rename', { viewId: 'release', name: long }, VOICE_ACTION_CALL)).toMatchObject({
                error: { code: 'invalid-input' }
            });
            expect(useDocument.getState().views).toHaveLength(2);
            expect(await createView(registry(), { kind: 'canvas', name: long.slice(1) })).toMatchObject({ status: 'completed' });
        });

        test('a browser is named after its address and a device after itself when nobody names them', async () => {
            expect(await createView(registry(), { kind: 'browser', url: 'localhost:5173' })).toMatchObject({ output: { view: 'localhost:5173' } });
            const device = completed(
                await createView(registry(), { kind: 'device', device: { platform: 'ios', kind: 'simulator', name: 'iPhone 17', runtime: 'iOS 27.0' } })
            );
            expect(useDocument.getState().views.find((view) => view.id === device.output.viewId)).toMatchObject({
                kind: 'device',
                name: 'iPhone 17',
                device: { platform: 'ios', name: 'iPhone 17' }
            });
            expect(await createView(registry(), { kind: 'device' })).toMatchObject({ error: { code: 'missing-device' } });
            expect(await createView(registry(), { kind: 'device' }, VOICE_ACTION_CALL)).toMatchObject({ error: { code: 'forbidden-field' } });
        });

        test('a session handed on goes on in the CLI it ran in, where it worked, and only a person hands one on', async () => {
            const terminal = completed(await createView(registry(), { kind: 'terminal', provider: 'claude', resume: 'sess-1', cwd: '/work' }));
            const made = useDocument.getState().views.find((view) => view.id === terminal.output.viewId);
            expect(made).toMatchObject({ kind: 'terminal', node: { provider: 'claude', resume: 'sess-1', cwd: '/work' } });
            expect(made?.kind === 'terminal' ? made.node.runtimeMode : 'not a terminal').toBeUndefined();
            expect(await createView(registry(), { kind: 'chat', resume: 'sess-1' })).toMatchObject({ error: { code: 'missing-provider' } });
            expect(await createView(registry(), { kind: 'chat', provider: 'claude', resume: 'sess-1' }, VOICE_ACTION_CALL)).toMatchObject({
                error: { code: 'forbidden-field' }
            });
        });

        test('a view moves right under another or to the top, and undo puts it back', async () => {
            const sketch = useDocument.getState().addDrawingView('Sketch');
            const ids = () => useDocument.getState().views.map((view) => view.id);
            const moved = await clientActions.execute('view.move', { viewId: sketch, afterViewId: 'main' }, PERSON_ACTION_CALL);
            expectUndoable(moved);
            expect(moved.output).toMatchObject({ index: 1, kind: 'drawing' });
            expect(ids()).toEqual(['main', sketch, 'release']);
            expect(await clientActions.undo(moved.undoToken, PERSON_ACTION_CALL)).toMatchObject({ status: 'completed' });
            expect(ids()).toEqual(['main', 'release', sketch]);
            expect(await clientActions.execute('view.move', { viewId: sketch, afterViewId: null }, PERSON_ACTION_CALL)).toMatchObject({ output: { index: 0 } });
            expect(ids()).toEqual([sketch, 'main', 'release']);
            expect(await clientActions.execute('view.move', { viewId: sketch, afterViewId: sketch }, PERSON_ACTION_CALL)).toMatchObject({
                error: { code: 'two-places' }
            });
            expect(await clientActions.execute('view.move', { viewId: sketch, afterViewId: 'main' }, VOICE_ACTION_CALL)).toMatchObject({
                error: { code: 'forbidden-action' }
            });
        });

        test('a duplicate lands under its source unopened, and undo takes back only a copy nobody opened', async () => {
            const copied: string[] = [];
            const drawings = createClientActionRegistry(useDocument, { copyViewContent: (kind, from, to) => void copied.push(`${kind}:${from}:${to}`) });
            const result = await drawings.execute('view.duplicate', { viewId: 'release' }, VOICE_ACTION_CALL);
            expectUndoable(result);
            expect(result.output).toMatchObject({ sourceViewId: 'release', view: 'Release copy', kind: 'canvas' });
            expect(useDocument.getState().views.map((view) => view.id)).toEqual(['main', 'release', result.output.viewId]);
            expect(useDocument.getState().activeViewId).toBe('main');
            expect(await drawings.undo(result.undoToken, VOICE_ACTION_CALL)).toMatchObject({ status: 'completed' });
            expect(useDocument.getState().views.map((view) => view.id)).toEqual(['main', 'release']);

            const sketch = useDocument.getState().addDrawingView('Sketch');
            const again = await drawings.execute('view.duplicate', { viewId: sketch }, VOICE_ACTION_CALL);
            expectUndoable(again);
            expect(copied).toEqual([`drawing:${sketch}:${again.output.viewId}`]);
            useDocument.getState().setActiveView(again.output.viewId);
            expect(await drawings.undo(again.undoToken, VOICE_ACTION_CALL)).toMatchObject({ status: 'failed', error: { code: 'stale-undo' } });
            expect(useDocument.getState().views.some((view) => view.id === again.output.viewId)).toBe(true);
            const terminal = useDocument.getState().addStandaloneView({ kind: 'terminal', name: 'Shell', node: {} });
            expect(await drawings.execute('view.duplicate', { viewId: terminal }, VOICE_ACTION_CALL)).toMatchObject({ error: { code: 'view-not-duplicable' } });
        });

        test('a view goes onto the canvas as the node it was and comes back out on undo', async () => {
            const chatId = useDocument.getState().addStandaloneView({ kind: 'chat', name: 'Research', node: {} });
            const result = await clientActions.execute('view.placeOnCanvas', { viewId: chatId }, VOICE_ACTION_CALL);
            expectUndoable(result);
            expect(result.output).toMatchObject({ view: 'Research', canvasViewId: 'main', canvas: 'Main' });
            expect(canvas().nodes[chatId]).toMatchObject({ kind: 'chat', title: 'Research' });
            expect(useDocument.getState().views.some((view) => view.id === chatId)).toBe(false);
            expect(await clientActions.undo(result.undoToken, VOICE_ACTION_CALL)).toMatchObject({ status: 'completed' });
            expect(useDocument.getState().views.find((view) => view.id === chatId)).toMatchObject({ kind: 'chat' });
            expect(await clientActions.execute('view.placeOnCanvas', { viewId: 'release' }, VOICE_ACTION_CALL)).toMatchObject({
                error: { code: 'view-not-placeable' }
            });
        });

        test('a view goes onto the canvas on screen in another cell rather than the one up last', async () => {
            useDocument.getState().splitFocused('right', 'release');
            useDocument.getState().setActiveView('main');
            const chatId = useDocument.getState().addStandaloneView({ kind: 'chat', name: 'Research', node: {} });
            expect(useDocument.getState().lastCanvasViewId).toBe('main');
            expect(viewIdsIn(useDocument.getState().layout!)).toEqual([chatId, 'release']);
            const result = await clientActions.execute('view.placeOnCanvas', { viewId: chatId }, VOICE_ACTION_CALL);
            expect(result).toMatchObject({ status: 'completed', output: { canvasViewId: 'release', canvas: 'Release' } });
            expect(viewIdsIn(useDocument.getState().layout!)).toEqual(['release']);
            expect(useDocument.getState().activeViewId).toBe('release');
            expect(defaultCanvases.of('release').getState().nodes[chatId]).toMatchObject({ kind: 'chat', title: 'Research' });
            expect(canvas().nodes[chatId]).toBeUndefined();
        });

        test('a canvas named goes before the one on screen, and only a canvas of the project can be named', async () => {
            const chatId = useDocument.getState().addStandaloneView({ kind: 'chat', name: 'Research', node: {} });
            expect(await clientActions.execute('view.placeOnCanvas', { viewId: chatId, canvasViewId: 'gone' }, VOICE_ACTION_CALL)).toMatchObject({
                error: { code: 'unknown-view' }
            });
            const shell = useDocument.getState().addStandaloneView({ kind: 'terminal', name: 'Shell', node: {} });
            expect(await clientActions.execute('view.placeOnCanvas', { viewId: chatId, canvasViewId: shell }, VOICE_ACTION_CALL)).toMatchObject({
                error: { code: 'not-a-canvas' }
            });
            useDocument.getState().splitFocused('right', 'main');
            const result = await clientActions.execute('view.placeOnCanvas', { viewId: chatId, canvasViewId: 'release' }, VOICE_ACTION_CALL);
            expect(result).toMatchObject({ status: 'completed', output: { canvasViewId: 'release', canvas: 'Release' } });
            expect(
                useDocument
                    .getState()
                    .exportViews()
                    .find((view) => view.id === 'release')
            ).toMatchObject({ nodes: [{ id: chatId }] });
            expect(canvas().nodes[chatId]).toBeUndefined();
        });

        test('a diagram is mirrored on the canvas it goes to, and the mirror goes on undo', async () => {
            const flow = useDocument.getState().addDiagramView('Flow');
            expect(useDocument.getState().activeViewId).toBe(flow);
            const result = await clientActions.execute('view.showOnCanvas', { viewId: flow }, VOICE_ACTION_CALL);
            expectUndoable(result);
            expect(useDocument.getState().activeViewId).toBe('main');
            expect(canvas().nodes[result.output.nodeId]).toMatchObject({ kind: 'diagram', viewId: flow, title: 'Flow' });
            expect(await clientActions.undo(result.undoToken, VOICE_ACTION_CALL)).toMatchObject({ status: 'completed' });
            expect(canvas().nodes[result.output.nodeId]).toBeUndefined();
            expect(useDocument.getState().views.some((view) => view.id === flow)).toBe(true);
        });

        test('only a person moves a view into the shared file, and the way back refuses once it moved again', async () => {
            expect(await clientActions.execute('view.share', { viewId: 'release', shared: true }, VOICE_ACTION_CALL)).toMatchObject({
                error: { code: 'forbidden-action' }
            });
            expect(useDocument.getState().shared).toEqual([]);
            const result = await clientActions.execute('view.share', { viewId: 'release', shared: true }, PERSON_ACTION_CALL);
            expectUndoable(result);
            expect(result.output).toEqual({ viewId: 'release', view: 'Release', shared: true, changed: true });
            expect(useDocument.getState().shared).toEqual(['release']);
            expect(await clientActions.undo(result.undoToken, PERSON_ACTION_CALL)).toMatchObject({ status: 'completed' });
            expect(useDocument.getState().shared).toEqual([]);
            const again = await clientActions.execute('view.share', { viewId: 'release', shared: true }, PERSON_ACTION_CALL);
            expectUndoable(again);
            await clientActions.execute('view.share', { viewId: 'release', shared: false }, PERSON_ACTION_CALL);
            expect(await clientActions.undo(again.undoToken, PERSON_ACTION_CALL)).toMatchObject({ error: { code: 'stale-undo' } });
            expect(useDocument.getState().shared).toEqual([]);
            const separator = useDocument.getState().addSeparatorView();
            expect(await clientActions.execute('view.share', { viewId: separator, shared: true }, PERSON_ACTION_CALL)).toMatchObject({
                error: { code: 'view-not-shareable' }
            });
        });

        test('a database view on a connection nobody shared stays out of the shared file', async () => {
            const orders = useDocument.getState().addDatabaseView('orders', { connectionId: 'shop', schema: 'shop', table: 'orders', mode: 'data' });
            expect(await clientActions.execute('view.share', { viewId: orders, shared: true }, PERSON_ACTION_CALL)).toMatchObject({
                error: { code: 'view-not-shareable' }
            });
            expect(useDocument.getState().shared).toEqual([]);
        });
    });

    describe('making nodes', () => {
        const registry = () => createClientActionRegistry(useDocument, { providers: () => [claude, codex] });

        test('a node lands where it was asked, an agent carries its CLI and a file its path', async () => {
            const agent = completed(await createNode(registry(), { kind: 'terminal', provider: 'claude', at: { x: 480, y: 320 } }));
            const node = canvas().nodes[agent.output.nodeId]!;
            expect(node).toMatchObject({ title: 'Claude Code', provider: 'claude' });
            expect(node.runtimeMode).toBeDefined();
            expect(Math.abs(node.x + node.w / 2 - 480)).toBeLessThanOrEqual(16);
            expect(Math.abs(node.y + node.h / 2 - 320)).toBeLessThanOrEqual(16);

            const file = completed(await createNode(registry(), { kind: 'file', path: 'src/main.ts' }));
            expect(canvas().nodes[file.output.nodeId]).toMatchObject({ kind: 'file', title: 'main.ts', path: 'src/main.ts' });
            expect(await createNode(registry(), { kind: 'file' })).toMatchObject({ error: { code: 'missing-path' } });
            expect(await createNode(registry(), { kind: 'note', provider: 'claude' })).toMatchObject({ error: { code: 'invalid-provider' } });
        });

        test('a node with no place asked lands in view, also beside one in the middle', async () => {
            canvas().setViewport({ w: 1000, h: 1000 });
            const camera = canvas().camera;
            const visible = visibleRect(camera, canvas().viewport);
            for (let i = 0; i < 3; i += 1) {
                const made = completed(await createNode(registry(), { kind: 'note' }));
                expect(liesWithin(visible, canvas().nodes[made.output.nodeId]!)).toBe(true);
            }
            expect(canvas().camera).toEqual(camera);
        });

        test('a pasted text is a note under the pointer, made and taken back in one step', async () => {
            const nodeId = await createNodeAction('note', { content: 'Call the printer\nabout the toner', at: { x: 480, y: 320 } });
            const node = canvas().nodes[nodeId!]!;
            expect(node).toMatchObject({ kind: 'note', title: 'Call the printer', body: 'Call the printer\nabout the toner' });
            expect(await registry().execute('history.undo', { viewId: 'main' }, PERSON_ACTION_CALL)).toMatchObject({ status: 'completed' });
            expect(canvas().nodes[nodeId!]).toBeUndefined();
            expect(await registry().execute('history.redo', { viewId: 'main' }, PERSON_ACTION_CALL)).toMatchObject({ status: 'completed' });
            expect(canvas().nodes[nodeId!]).toMatchObject({ body: 'Call the printer\nabout the toner' });
        });

        test('a login runs its command in the shell of the account it signs in', async () => {
            const login = { kind: 'terminal', title: 'Work login' } as const;
            const made = completed(
                await createNode(registry(), { ...login, provider: 'claude', account: 'claude_work', command: 'claude auth login' }, PERSON_ACTION_CALL)
            );
            expect(canvas().nodes[made.output.nodeId]).toMatchObject({
                title: 'Work login',
                provider: 'claude',
                account: 'claude_work',
                command: 'claude auth login'
            });
            // Without an account the command would replace the CLI in nobody's shell in particular.
            expect(await createNode(registry(), { ...login, provider: 'claude', command: 'claude auth login' }, PERSON_ACTION_CALL)).toMatchObject({
                error: { code: 'invalid-provider' }
            });
            expect(await createNode(registry(), { ...login, account: 'claude_work' }, PERSON_ACTION_CALL)).toMatchObject({
                error: { code: 'missing-provider' }
            });
        });

        test('a session goes on in a node beside it, where it worked and in the mode it has', async () => {
            const chat = completed(
                await createNode(registry(), { kind: 'chat', title: 'Release notes', provider: 'claude', resume: 'sess-9', cwd: '/work' }, PERSON_ACTION_CALL)
            );
            expect(canvas().nodes[chat.output.nodeId]).toMatchObject({
                kind: 'chat',
                title: 'Release notes',
                provider: 'claude',
                providerFixed: true,
                resume: 'sess-9',
                cwd: '/work'
            });
            expect(await createNode(registry(), { kind: 'terminal', provider: 'claude', resume: 'sess-9' })).toMatchObject({
                error: { code: 'forbidden-field' }
            });
            expect(await createNode(registry(), { kind: 'note', title: 'x'.repeat(MAX_TITLE_LENGTH + 1) })).toMatchObject({ error: { code: 'invalid-input' } });
        });

        test('a person draws a line from one node into another, once, and undo takes it away', async () => {
            const note = await createNode(registry(), { kind: 'note', content: 'Draft the notes' });
            const chat = await createNode(registry(), { kind: 'chat' });
            if (note.status !== 'completed' || chat.status !== 'completed') {
                throw new Error('Expected two nodes');
            }
            const from = note.output.nodeId;
            const to = chat.output.nodeId;
            const link = (input: Partial<ActionInput<'link.create'>>) =>
                clientActions.execute('link.create', { viewId: 'main', from, to: [to], ...input }, PERSON_ACTION_CALL);
            const drawn = await link({});
            expectUndoable(drawn);
            expect(drawn.output.edges).toEqual([expect.objectContaining({ from, to, state: 'new', way: 'out' })]);
            expect(canvas().edges).toEqual([expect.objectContaining({ from, to, label: 'context' })]);
            expect(await link({})).toMatchObject({ output: { edges: [expect.objectContaining({ state: 'existing' })] } });
            expect(canvas().edges).toHaveLength(1);
            expect(await clientActions.undo(drawn.undoToken, PERSON_ACTION_CALL)).toMatchObject({ status: 'completed' });
            expect(canvas().edges).toEqual([]);

            expect(await link({ from: null })).toMatchObject({ error: { code: 'missing-from' } });
            expect(await link({ to: [from] })).toMatchObject({ error: { code: 'self-link' } });
            expect(await link({ to: ['gone'] })).toMatchObject({ error: { code: 'unknown-node' } });
            expect(await link({ label: 'reads' })).toMatchObject({ error: { code: 'forbidden-field' } });
            expect(await clientActions.execute('link.create', { viewId: 'main', from, to: [to] }, VOICE_ACTION_CALL)).toMatchObject({
                error: { code: 'forbidden-action' }
            });
        });

        test('text is written where it was asked and goes again on undo', async () => {
            const result = await clientActions.execute('canvasText.create', { viewId: 'main', text: 'Launch', at: { x: 96, y: 64 } }, VOICE_ACTION_CALL);
            expectUndoable(result);
            expect(canvas().texts[result.output.textId]).toMatchObject({ text: 'Launch', x: 96, y: 64 });
            expect(canvas().editingTextId).toBeNull();
            expect(await clientActions.undo(result.undoToken, VOICE_ACTION_CALL)).toMatchObject({ status: 'completed' });
            expect(canvas().texts[result.output.textId]).toBeUndefined();
        });

        test('an empty text opens for typing, the way a double-click starts one', async () => {
            const result = completed(await clientActions.execute('canvasText.create', { viewId: 'main', text: null, at: null }, PERSON_ACTION_CALL));
            expect(canvas().editingTextId).toBe(result.output.textId);
        });
    });

    describe('moving nodes between views', () => {
        const withLine = (): void => {
            const shell = canvas().addNode('terminal', { x: 0, y: 0 }, { title: 'Shell' })!;
            const notes = canvas().addNode('note', { x: 800, y: 0 }, { title: 'Notes' })!;
            canvas().addEdge(notes, shell);
        };
        const shellId = (): string => Object.values(canvas().nodes).find((node) => node.title === 'Shell')!.id;

        test('a node with lines asks Voice before it leaves them behind as a view', async () => {
            withLine();
            const nodeId = shellId();
            const edges = structuredClone(canvas().edges);
            const asked = await clientActions.execute('node.promoteToView', { viewId: 'main', nodeId }, VOICE_ACTION_CALL);
            expect(asked).toMatchObject({ status: 'needs_confirmation', confirmation: { consequences: ['1 line drawn to it will be removed.'] } });
            expect(canvas().nodes[nodeId]).toBeDefined();
            expect(canvas().edges).toEqual(edges);
            expect(useDocument.getState().views.some((view) => view.id === nodeId)).toBe(false);
            const result = await confirmed(clientActions, asked);
            expect(result).toMatchObject({ status: 'completed', output: { view: 'Shell', kind: 'terminal' } });
            expect(useDocument.getState().views.find((view) => view.id === nodeId)).toMatchObject({ kind: 'terminal', name: 'Shell' });
            expectUndoable(result);
            expect(await clientActions.undo(result.undoToken, VOICE_ACTION_CALL)).toMatchObject({ status: 'completed' });
            expect(useDocument.getState().views.some((view) => view.id === nodeId)).toBe(false);
        });

        test('a note stays a node', async () => {
            const noteId = canvas().addNode('note', { x: 0, y: 0 })!;
            expect(await clientActions.execute('node.promoteToView', { viewId: 'main', nodeId: noteId }, VOICE_ACTION_CALL)).toMatchObject({
                error: { code: 'node-not-promotable' }
            });
        });

        test('a node moves to another canvas after Voice hears about its lines, and the same canvas is refused', async () => {
            withLine();
            const nodeId = shellId();
            const nodes = structuredClone(canvas().nodes);
            const edges = structuredClone(canvas().edges);
            const views = structuredClone(useDocument.getState().views);
            const saving = fakeSaving();
            const registry = createClientActionRegistry(useDocument, { saving });
            const asked = await registry.execute('node.moveToView', { viewId: 'main', nodeId, targetViewId: 'release' }, VOICE_ACTION_CALL);
            expect(canvas().nodes).toEqual(nodes);
            expect(canvas().edges).toEqual(edges);
            expect(useDocument.getState().views).toEqual(views);
            const moved = await confirmed(registry, asked);
            expect(moved).toMatchObject({ status: 'completed', output: { node: 'Shell', target: 'Release' } });
            expect(canvas().nodes[nodeId]).toBeUndefined();
            const release = useDocument.getState().views.find((view) => view.id === 'release');
            expect(release?.kind === 'canvas' && release.nodes.some((node) => node.id === nodeId)).toBe(true);
            // Saved whole, and one step of the canvas's history like any move between canvases.
            expect(saving.saves).toBe(1);
            expect(await registry.execute('history.undo', { viewId: 'main' }, PERSON_ACTION_CALL)).toMatchObject({ output: { changed: true } });
            expect(canvas().nodes[nodeId]).toBeDefined();
            expect(canvas().edges).toEqual(edges);
            // The way back is a save of its own.
            expect(saving.saves).toBe(2);
            const notes = Object.values(canvas().nodes).find((node) => node.title === 'Notes')!.id;
            expect(await clientActions.execute('node.moveToView', { viewId: 'main', nodeId: notes, targetViewId: 'main' }, VOICE_ACTION_CALL)).toMatchObject({
                error: { code: 'same-view' }
            });
        });
    });

    describe('a node Voice moves to another canvas is weighed as the menu weighs it', () => {
        const shell = (): string => canvas().addNode('terminal', { x: 0, y: 0 }, { title: 'Shell' })!;

        test('into the shared file only after Voice heard that', async () => {
            const nodeId = shell();
            const registry = createClientActionRegistry(useDocument, { saving: fakeSaving() });
            await registry.execute('view.share', { viewId: 'release', shared: true }, PERSON_ACTION_CALL);

            const asked = await registry.execute('node.moveToView', { viewId: 'main', nodeId, targetViewId: 'release' }, VOICE_ACTION_CALL);

            expect(asked).toMatchObject({
                status: 'needs_confirmation',
                confirmation: { consequences: ['The moved items go into the shared project file, which your team commits.'] }
            });
            expect(canvas().nodes[nodeId]).toBeDefined();
            expect(await confirmed(registry, asked)).toMatchObject({ status: 'completed', output: { target: 'Release' } });
            expect(canvas().nodes[nodeId]).toBeUndefined();
        });

        test('a line drawn while the other edits were on their way is not cut unasked', async () => {
            const nodeId = shell();
            const saving = fakeSaving();
            // Another writer's line reaches this canvas while the move waits for the file.
            saving.flush = async () => {
                canvas().addEdge(canvas().addNode('note', { x: 800, y: 0 })!, nodeId);
            };
            const registry = createClientActionRegistry(useDocument, { saving });

            expect(await registry.execute('node.moveToView', { viewId: 'main', nodeId, targetViewId: 'release' }, VOICE_ACTION_CALL)).toMatchObject({
                error: { code: 'consequences-changed' }
            });
            expect(canvas().nodes[nodeId]).toBeDefined();
            expect(canvas().edges).toHaveLength(1);
            expect(saving.saves).toBe(0);
        });
    });

    describe('layouts and locks', () => {
        const shift = (nodeId: string): void => {
            canvas().select([nodeId]);
            canvas().moveSelected(160, 0, true);
            canvas().settleMove();
        };

        test('a saved layout brings nodes back, and undo puts them where they were moved', async () => {
            const nodeId = canvas().addNode('note', { x: 0, y: 0 })!;
            const home = canvas().nodes[nodeId]!.x;
            expect(await clientActions.execute('layout.save', { viewId: 'main', name: 'Home' }, VOICE_ACTION_CALL)).toMatchObject({
                status: 'completed',
                output: { replaced: false }
            });
            shift(nodeId);
            const applied = await clientActions.execute('layout.apply', { viewId: 'main', name: 'Home' }, VOICE_ACTION_CALL);
            expect(canvas().nodes[nodeId]!.x).toBe(home);
            expectUndoable(applied);
            expect(await clientActions.undo(applied.undoToken, VOICE_ACTION_CALL)).toMatchObject({ status: 'completed' });
            expect(canvas().nodes[nodeId]!.x).toBe(home + 160);
            expect(await clientActions.execute('layout.apply', { viewId: 'main', name: 'Away' }, VOICE_ACTION_CALL)).toMatchObject({
                error: { code: 'unknown-layout' }
            });
        });

        test('saving over a layout asks Voice first, and undo brings the old one back', async () => {
            const nodeId = canvas().addNode('note', { x: 0, y: 0 })!;
            canvas().saveLayout('Home');
            const before = canvas().layouts[0];
            shift(nodeId);
            const asked = await clientActions.execute('layout.save', { viewId: 'main', name: 'Home' }, VOICE_ACTION_CALL);
            expect(canvas().layouts).toEqual([before!]);
            const replaced = await confirmed(clientActions, asked);
            expect(replaced).toMatchObject({ status: 'completed', output: { replaced: true } });
            expect(canvas().layouts[0]).not.toEqual(before);
            expectUndoable(replaced);
            expect(await clientActions.undo(replaced.undoToken, VOICE_ACTION_CALL)).toMatchObject({ status: 'completed' });
            expect(canvas().layouts).toEqual([before!]);
        });

        test('deleting a layout asks Voice first and undo restores it, unless one of that name came back', async () => {
            canvas().saveLayout('Home');
            const saved = canvas().layouts[0]!;
            const asked = await clientActions.execute('layout.delete', { viewId: 'main', name: 'Home' }, VOICE_ACTION_CALL);
            expect(canvas().layouts).toEqual([saved]);
            const deleted = await confirmed(clientActions, asked);
            expect(canvas().layouts).toEqual([]);
            expectUndoable(deleted);
            expect(await clientActions.undo(deleted.undoToken, VOICE_ACTION_CALL)).toMatchObject({ status: 'completed' });
            expect(canvas().layouts).toEqual([saved]);
            const deletedAgain = await clientActions.execute('layout.delete', { viewId: 'main', name: 'Home' }, VOICE_ACTION_CALL);
            const gone = await confirmed(clientActions, deletedAgain);
            expectUndoable(gone);
            canvas().saveLayout('Home');
            const back = canvas().layouts;
            expect(await clientActions.undo(gone.undoToken, VOICE_ACTION_CALL)).toMatchObject({ error: { code: 'stale-undo' } });
            expect(canvas().layouts).toEqual(back);
        });

        test('select all names text too, and a store that is no canvas editor selects in place', async () => {
            canvas().addNode('note', { x: 0, y: 0 }, { title: 'Plan' });
            canvas().addText({ x: 10, y: 10 });
            const [text] = Object.keys(canvas().texts);
            canvas().select([]);
            selectAllAction(defaultCanvases.of('main'));
            await Promise.resolve();
            expect(canvas().selection).toEqual([...canvas().order, text!]);
            const loose = createCanvasStore();
            loose.getState().loadView(main, null);
            const note = loose.getState().addNode('note', { x: 0, y: 0 })!;
            loose.getState().select([]);
            canvas().select([]);
            selectAllAction(loose);
            expect(loose.getState().selection).toEqual([note]);
            expect(canvas().selection).toEqual([]);
            expect(await clientActions.execute('canvas.select', { viewId: 'main', nodeIds: [text!] }, VOICE_ACTION_CALL)).toMatchObject({
                output: { nodeIds: [text], nodes: [''] }
            });
            expect(await clientActions.execute('canvas.select', { viewId: 'main', nodeIds: ['nothing'] }, VOICE_ACTION_CALL)).toMatchObject({
                error: { code: 'unknown-node' }
            });
        });

        test('marks a view with a picked icon, takes the mark away with null, and undo gives the old one back', async () => {
            const marked = await clientActions.execute('view.setIcon', { viewId: 'release', icon: 'rocket' }, VOICE_ACTION_CALL);
            expect(marked).toMatchObject({ status: 'completed', output: { viewId: 'release', kind: 'canvas', icon: { kind: 'lucide', value: 'rocket' } } });
            expect(useDocument.getState().views[1]).toMatchObject({ icon: { kind: 'lucide', value: 'rocket' } });
            expect(await clientActions.execute('view.setIcon', { viewId: 'release', icon: 'no-such-icon' }, VOICE_ACTION_CALL)).toMatchObject({
                error: { code: 'unknown-icon' }
            });
            const cleared = await clientActions.execute('view.setIcon', { viewId: 'release', icon: null }, PERSON_ACTION_CALL);
            expectUndoable(cleared);
            expect(useDocument.getState().views[1]).toMatchObject({ icon: undefined });
            expect(await clientActions.undo(cleared.undoToken, PERSON_ACTION_CALL)).toMatchObject({ status: 'completed' });
            expect(useDocument.getState().views[1]).toMatchObject({ icon: { kind: 'lucide', value: 'rocket' } });
        });

        test('a symbol takes an image away, and undo asks the machine for both back in one write', async () => {
            const image = { light: { digest: 'a'.repeat(64), ext: 'png' } };
            const sent: unknown[] = [];
            const marks = createClientActionRegistry(useDocument, {
                viewImages: {
                    setViewImage: async (viewId, payload) => {
                        sent.push({ viewId, payload });
                        return { rev: 3, image };
                    }
                }
            });
            useDocument.setState({
                views: useDocument
                    .getState()
                    .views.map((view) =>
                        view.id === 'release' ? { ...view, icon: { kind: 'lucide', value: 'star' }, iconImage: image } : view
                    ) as ProjectView[]
            });

            const marked = await marks.execute('view.setIcon', { viewId: 'release', icon: 'rocket' }, VOICE_ACTION_CALL);
            expectUndoable(marked);
            expect(useDocument.getState().views[1]).toMatchObject({ icon: { kind: 'lucide', value: 'rocket' }, iconImage: undefined });
            expect(await marks.undo(marked.undoToken, VOICE_ACTION_CALL)).toMatchObject({ status: 'completed' });
            // Never a save of its own: the machine holds the undo to what the view wears and finds the image's file.
            expect(sent).toEqual([
                {
                    viewId: 'release',
                    payload: { restore: image, icon: { kind: 'lucide', value: 'star' }, expect: { image: null, icon: { kind: 'lucide', value: 'rocket' } } }
                }
            ]);
        });

        test('gives a view an image through the machine, and undo puts back what the machine says it replaced', async () => {
            const image = { light: { digest: 'c'.repeat(64), ext: 'png' } };
            const theirs = { light: { digest: 'b'.repeat(64), ext: 'png' } };
            const sent: unknown[] = [];
            let previous: { image: typeof theirs | null; icon: null } | undefined;
            const images = createClientActionRegistry(useDocument, {
                viewImages: {
                    setViewImage: async (viewId, payload) => {
                        sent.push({ viewId, payload });
                        return { rev: 2, image: payload !== null && 'mime' in payload ? image : null, ...(previous === undefined ? {} : { previous }) };
                    }
                }
            });
            const upload = { viewId: 'release', image: { mime: 'image/png', base64: 'iVBORw0KGgo=' } };

            // A machine from before `previous` leaves the undo to what this screen showed.
            const given = await images.execute('view.setImage', upload, PERSON_ACTION_CALL);
            expectUndoable(given);
            expect(given.output).toEqual({ viewId: 'release', kind: 'canvas', image });
            expect(await images.undo(given.undoToken, PERSON_ACTION_CALL)).toMatchObject({ status: 'completed' });
            expect(sent[1]).toEqual({ viewId: 'release', payload: { restore: null, expect: { image, icon: null } } });

            // Another client's image went in between, which the machine replaced and the undo gives back.
            previous = { image: theirs, icon: null };
            const over = await images.execute('view.setImage', upload, PERSON_ACTION_CALL);
            expectUndoable(over);
            await images.undo(over.undoToken, PERSON_ACTION_CALL);
            expect(sent[3]).toEqual({ viewId: 'release', payload: { restore: theirs, expect: { image, icon: null } } });
            expect(await images.execute('view.setImage', { viewId: 'nowhere', image: null }, PERSON_ACTION_CALL)).toMatchObject({ status: 'failed' });
        });

        test('flags a view and a node on the canvas on screen, takes them off with null, and undo puts them back', async () => {
            canvas().addNode('note', { x: 0, y: 0 }, { title: 'Plan' });
            const [note] = canvas().order;
            const flagged = await clientActions.execute('flag.set', { ids: ['release', note!], color: 'blue' }, PERSON_ACTION_CALL);
            expect(flagged).toMatchObject({
                status: 'completed',
                output: {
                    flags: [
                        { id: 'release', target: 'view', previous: null },
                        { id: note, target: 'node', previous: null }
                    ],
                    color: 'blue',
                    changed: true
                }
            });
            expect(useDocument.getState().flags).toEqual({ release: 'blue', [note!]: 'blue' });
            const cleared = await clientActions.execute('flag.set', { ids: ['release'], color: null }, PERSON_ACTION_CALL);
            expectUndoable(cleared);
            expect(useDocument.getState().flags).toEqual({ [note!]: 'blue' });
            expect(await clientActions.undo(cleared.undoToken, PERSON_ACTION_CALL)).toMatchObject({ status: 'completed' });
            expect(useDocument.getState().flags).toEqual({ release: 'blue', [note!]: 'blue' });
            expect(await clientActions.execute('flag.set', { ids: ['nothing'], color: 'red' }, PERSON_ACTION_CALL)).toMatchObject({
                error: { code: 'unknown-target' }
            });
            // Voice has no words for a flag yet.
            expect(await clientActions.execute('flag.set', { ids: ['release'], color: 'red' }, VOICE_ACTION_CALL)).toMatchObject({ status: 'failed' });
        });

        test('the flag shortcut flags the selection, else the view, and a second press takes the flags off', async () => {
            canvas().addNode('note', { x: 0, y: 0 }, { title: 'Plan' });
            const [note] = canvas().order;
            canvas().select([]);
            toggleFlagAction();
            await Promise.resolve();
            expect(useDocument.getState().flags).toEqual({ main: 'red' });
            canvas().select([note!]);
            toggleFlagAction();
            await Promise.resolve();
            expect(useDocument.getState().flags).toEqual({ main: 'red', [note!]: 'red' });
            toggleFlagAction();
            await Promise.resolve();
            expect(useDocument.getState().flags).toEqual({ main: 'red' });
        });

        test('locks one gesture or all four', async () => {
            expect(await clientActions.execute('canvas.setLocks', { viewId: 'main', locked: true, gestures: ['move'] }, VOICE_ACTION_CALL)).toMatchObject({
                output: { locks: { pan: false, zoom: false, move: true, resize: false } }
            });
            await clientActions.execute('canvas.setLocks', { viewId: 'main', locked: true, gestures: null }, VOICE_ACTION_CALL);
            expect(canvas().locks).toEqual({ pan: true, zoom: true, move: true, resize: true });
            await clientActions.execute('canvas.setLocks', { viewId: 'main', locked: false, gestures: null }, PERSON_ACTION_CALL);
            expect(canvas().locks).toEqual({ pan: false, zoom: false, move: false, resize: false });
        });
    });

    describe('the grid', () => {
        test('splits with the view that is not on screen yet, moves the focus and closes every cell', async () => {
            expect(await clientActions.execute('split.create', { direction: 'right', viewId: null }, VOICE_ACTION_CALL)).toMatchObject({
                status: 'completed',
                output: { viewId: 'release', view: 'Release', direction: 'right' }
            });
            expect(await clientActions.execute('split.create', { direction: 'down', viewId: null }, VOICE_ACTION_CALL)).toMatchObject({
                error: { code: 'no-free-view' }
            });
            expect(await clientActions.execute('split.focus', { direction: 'left' }, VOICE_ACTION_CALL)).toMatchObject({
                output: { viewId: 'main', changed: true }
            });
            expect(await clientActions.execute('split.focus', { direction: 'left' }, VOICE_ACTION_CALL)).toMatchObject({
                output: { viewId: 'main', changed: false }
            });
            expect(await clientActions.execute('split.close', { viewId: 'release' }, VOICE_ACTION_CALL)).toMatchObject({
                output: { viewId: 'release', view: 'Release' }
            });
            expect(useDocument.getState().views.some((view) => view.id === 'release')).toBe(true);
            expect(await clientActions.execute('split.close', { viewId: null }, VOICE_ACTION_CALL)).toMatchObject({
                status: 'completed',
                output: { viewId: 'main', view: 'Main' }
            });
            expect(useDocument.getState().layout).toBeNull();
            expect(await clientActions.execute('split.close', { viewId: null }, VOICE_ACTION_CALL)).toMatchObject({ error: { code: 'no-grid' } });
        });

        test('places a view against the edge of a named cell, and workspace.inspect names the cells', async () => {
            expect(await placeView({ viewId: 'release', cellViewId: 'main', zone: 'down' }, VOICE_ACTION_CALL)).toMatchObject({
                status: 'completed',
                output: { viewId: 'release', view: 'Release', cellViewId: 'main', zone: 'down', created: [] }
            });
            expect(await clientActions.execute('workspace.inspect', {}, VOICE_ACTION_CALL)).toMatchObject({
                output: {
                    cells: [
                        { viewId: 'main', view: 'Main', column: 0, cell: 0, focused: false },
                        { viewId: 'release', view: 'Release', column: 0, cell: 1, focused: true }
                    ]
                }
            });
            expect(await placeView({ viewId: 'release', cellViewId: 'release', zone: 'left' }, VOICE_ACTION_CALL)).toMatchObject({
                error: { code: 'no-room' }
            });
            expect(await placeView({ viewId: 'release', cellViewId: 'gone', zone: 'left' }, VOICE_ACTION_CALL)).toMatchObject({
                error: { code: 'view-not-shown' }
            });
        });

        test('dropped files open loose cells; Voice stays inside the project folder', async () => {
            useProject.setState({ current: { ...PROJECT, folder: '/repo' } });
            try {
                const outside = await placeView({ paths: ['/elsewhere/notes.md'], zone: 'right' }, VOICE_ACTION_CALL);
                expect(outside).toMatchObject({ error: { code: 'outside-project' } });
                expect(useDocument.getState().views).toHaveLength(2);
                expect(useFiles.getState().tabs).toEqual([]);
                const placed = completed(await placeView({ paths: ['/repo/a.ts', '/elsewhere/b.ts'], zone: 'right' }));
                expect(placed.output.created).toHaveLength(2);
                expect(useFiles.getState().tabs.map((tab) => tab.key)).toEqual(['/repo/a.ts', '/elsewhere/b.ts']);
                expect(useDocument.getState().views).toHaveLength(2);
                expect(useDocument.getState().fileViews()).toHaveLength(2);
                expect(useDocument.getState().edits).toBe(0);
                expect(useDocument.getState().layout?.columns.map((column) => column.cells.map((cell) => cell.viewId))).toEqual([
                    ['main'],
                    [placed.output.created[0]],
                    [placed.output.created[1]]
                ]);
            } finally {
                useProject.setState({ current: null });
            }
        });

        test('files from the panel join a plain view as tabs without first opening or replacing it', async () => {
            expect(await placeView({ paths: ['/repo/a.ts', '/repo/b.ts'], cellViewId: 'main', zone: 'center' })).toMatchObject({
                status: 'completed',
                output: { created: ['/repo/a.ts', '/repo/b.ts'] }
            });
            expect(useDocument.getState().layout!.columns).toHaveLength(1);
            expect(useDocument.getState().layout!.columns[0]!.cells[0].tabs).toEqual(['main', '/repo/a.ts', '/repo/b.ts']);
            expect(useDocument.getState().views).toHaveLength(2);
            expect(useDocument.getState().edits).toBe(0);
        });

        test('files dropped on a gap keep their order and move existing tabs instead of duplicating them', async () => {
            useDocument.getState().dropViewAsTab('release', { column: 0, cell: 0 }, null);
            await placeView({ paths: ['/repo/a.ts', '/repo/b.ts'], cellViewId: 'main', zone: 'center', tabGap: 1 });
            expect(useDocument.getState().layout!.columns[0]!.cells[0].tabs).toEqual(['main', '/repo/a.ts', '/repo/b.ts', 'release']);
            await placeView({ paths: ['/repo/a.ts'], cellViewId: 'main', zone: 'center', tabGap: 4 });
            expect(useDocument.getState().layout!.columns[0]!.cells[0].tabs).toEqual(['main', '/repo/b.ts', 'release', '/repo/a.ts']);
            expect(useFiles.getState().tabs).toHaveLength(2);
        });

        test('a multi-file drop continues when its first file already fills the target', async () => {
            useFiles.getState().open('/repo/a.ts', 5);
            await placeView({ paths: ['/repo/a.ts', '/repo/b.ts'], cellViewId: '/repo/a.ts', zone: 'center' });
            expect(useDocument.getState().layout!.columns[0]!.cells[0].tabs).toEqual(['/repo/a.ts', '/repo/b.ts']);
        });

        test('a loose file can move between cells and close without becoming a saved view', async () => {
            const id = useFiles.getState().dropFile('/repo/a.ts', 5, { column: 0, cell: 0 }, 'right')!;
            expect(await placeView({ viewId: id, cellViewId: 'main', zone: 'down' })).toMatchObject({
                status: 'completed',
                output: { viewId: id, view: 'a.ts', created: [] }
            });
            expect(useDocument.getState().layout?.columns.map((column) => column.cells.map((cell) => cell.viewId))).toEqual([['main', id]]);
            expect(await clientActions.execute('split.close', { viewId: id }, PERSON_ACTION_CALL)).toMatchObject({
                status: 'completed',
                output: { viewId: id, view: 'a.ts' }
            });
            expect(useFiles.getState().tabs).toEqual([]);
            expect(useDocument.getState().views).toHaveLength(2);
        });
    });

    describe('clearing a terminal', () => {
        test('asks Voice before the scrollback goes, and never lets an agent clear it', async () => {
            const cleared: string[] = [];
            const registry = createClientActionRegistry(useDocument, { clearTerminal: (id) => void cleared.push(id) });
            const terminalId = canvas().addNode('terminal', { x: 0, y: 0 }, { title: 'Shell' })!;
            expect(await registry.execute('terminal.clear', { terminalId }, { actor: { kind: 'agent', id: 'agent-1' }, context: undefined })).toMatchObject({
                error: { code: 'forbidden-action' }
            });
            const asked = await registry.execute('terminal.clear', { terminalId }, VOICE_ACTION_CALL);
            expect(asked).toMatchObject({ status: 'needs_confirmation', confirmation: { title: 'Clear terminal “Shell”?' } });
            expect(cleared).toEqual([]);
            expect(await confirmed(registry, asked)).toMatchObject({ status: 'completed', output: { terminal: 'Shell' } });
            expect(cleared).toEqual([terminalId]);
            expect(await registry.execute('terminal.clear', { terminalId: 'gone' }, VOICE_ACTION_CALL)).toMatchObject({ error: { code: 'unknown-terminal' } });
        });
    });

    const deletionCrew: ProjectCanvasView = {
        kind: 'canvas',
        id: 'crew',
        name: 'Crew',
        nodes: [{ id: 'helper', kind: 'chat', title: 'Helper', x: 0, y: 0, w: 400, h: 300 }],
        texts: [],
        edges: [],
        layouts: []
    };

    /* A machine where the notes have unsaved changes, Research is in a turn and opened Helper. */
    const machineWith = (saves: boolean) => {
        const unsaved = new Set(['/repo/docs/notes.md']);
        const saved: string[] = [];
        const registry = createClientActionRegistry(useDocument, {
            viewDeletion: {
                folder: () => '/repo',
                isUnsaved: (path) => unsaved.has(path),
                save: async (path) => {
                    saved.push(path);
                    if (saves) {
                        unsaved.delete(path);
                    }
                    return saves;
                },
                working: (node) => node.id === 'research',
                endedBy: async (nodeIds) => (nodeIds.includes('research') ? ['helper', 'gone'] : [])
            }
        });
        return { registry, saved };
    };

    describe('deleting nodes', () => {
        const board: ProjectCanvasView = {
            ...main,
            nodes: [
                { id: 'notes', kind: 'file', title: 'notes.md', path: 'docs/notes.md', x: 0, y: 0, w: 400, h: 300 },
                { id: 'research', kind: 'chat', title: 'Research', x: 500, y: 0, w: 400, h: 300 }
            ]
        };
        beforeEach(() => {
            useDocument.getState().load({ ...document, views: [board, deletionCrew] }, { activeViewId: 'main', views: {} });
            canvas().loadView(board, null);
            defaultCanvases.focus('main');
        });

        test('names the files it saves and the agents it ends, and saves before it deletes', async () => {
            const { registry, saved } = machineWith(true);
            const asked = await registry.execute('node.delete', { viewId: 'main', nodeIds: ['notes', 'research'] }, VOICE_ACTION_CALL);
            expect(asked).toMatchObject({
                status: 'needs_confirmation',
                confirmation: {
                    title: 'Delete 2 nodes?',
                    consequences: [
                        'The nodes and their connections will be removed.',
                        '1 chat or terminal session may be ended.',
                        'Unsaved changes to “notes.md” will be saved first.',
                        '“Research” is still working and will be stopped.',
                        '“Helper” and an agent were started from these nodes and will end too.'
                    ]
                }
            });
            expect(saved).toEqual([]);
            expect(canvas().order).toEqual(['notes', 'research']);
            expect(await confirmed(registry, asked)).toMatchObject({ status: 'completed', output: { nodes: ['notes.md', 'Research'] } });
            expect(saved).toEqual(['/repo/docs/notes.md']);
            expect(canvas().order).toEqual([]);
        });

        test('keeps the nodes when a file among them does not save', async () => {
            const { registry } = machineWith(false);
            const asked = await registry.execute('node.delete', { viewId: 'main', nodeIds: ['notes'] }, VOICE_ACTION_CALL);
            expect(await confirmed(registry, asked)).toMatchObject({ status: 'failed', error: { code: 'unsaved-files' } });
            expect(canvas().nodes.notes).toBeDefined();
        });
    });

    describe('deleting a view', () => {
        const board: ProjectCanvasView = {
            kind: 'canvas',
            id: 'board',
            name: 'Board',
            nodes: [
                { id: 'notes', kind: 'file', title: 'notes.md', path: 'docs/notes.md', x: 0, y: 0, w: 400, h: 300 },
                { id: 'research', kind: 'chat', title: 'Research', x: 500, y: 0, w: 400, h: 300 },
                { id: 'shell', kind: 'terminal', title: 'Shell', x: 1000, y: 0, w: 400, h: 300 }
            ],
            texts: [],
            edges: [],
            layouts: []
        };

        const hasBoard = (): boolean => useDocument.getState().views.some((view) => view.id === 'board');

        beforeEach(() => {
            useDocument.getState().load({ ...document, views: [main, board, deletionCrew] }, { activeViewId: 'main', views: {} });
        });

        test('names the files it saves and the agents it ends, and saves before it deletes', async () => {
            const { registry, saved } = machineWith(true);
            const asked = await registry.execute('view.delete', { viewId: 'board' }, VOICE_ACTION_CALL);
            expectQuestion(asked);
            expect(asked.confirmation.consequences).toEqual([
                'The view and its 3 nodes will be removed.',
                '2 chat or terminal sessions may be ended.',
                'Unsaved changes to “notes.md” will be saved first.',
                '“Research” is still working and will be stopped.',
                '“Helper” and an agent were started from this view and will end too.'
            ]);
            expect(saved).toEqual([]);
            expect(hasBoard()).toBe(true);
            expect(await registry.confirm(asked.confirmationToken, true, VOICE_ACTION_CALL)).toMatchObject({
                status: 'completed',
                output: { viewId: 'board', view: 'Board', kind: 'canvas' }
            });
            expect(saved).toEqual(['/repo/docs/notes.md']);
            expect(hasBoard()).toBe(false);
        });

        test('counts every chat of a design, and calls a separator what it is', async () => {
            const design: ProjectView = {
                kind: 'design',
                id: 'pricing',
                name: 'Pricing',
                path: 'design/pricing.html',
                node: { provider: 'claude' },
                chats: [{ id: 'pricing-2', name: 'Pricing 2', node: {} }]
            };
            useDocument.getState().load({ ...document, views: [main, design, { kind: 'separator', id: 'line' }] }, { activeViewId: 'main', views: {} });
            const { registry } = machineWith(true);
            const asked = await registry.execute('view.delete', { viewId: 'pricing' }, VOICE_ACTION_CALL);
            expectQuestion(asked);
            expect(asked.confirmation.consequences).toContain('2 chat or terminal sessions may be ended.');
            expect(await registry.execute('view.delete', { viewId: 'line' }, VOICE_ACTION_CALL)).toMatchObject({
                confirmation: { title: 'Delete this separator?' }
            });
        });

        test('keeps the view when a file it shows does not save', async () => {
            const { registry, saved } = machineWith(false);
            const asked = await registry.execute('view.delete', { viewId: 'board' }, VOICE_ACTION_CALL);
            expectQuestion(asked);
            expect(await registry.confirm(asked.confirmationToken, true, VOICE_ACTION_CALL)).toMatchObject({
                status: 'failed',
                error: { code: 'unsaved-files' }
            });
            expect(saved).toEqual(['/repo/docs/notes.md']);
            expect(hasBoard()).toBe(true);
        });
    });
});

describe('moving a selection to another canvas', () => {
    function move(registry: ActionRegistry<void>, ids: string[], target: { targetViewId?: string; newViewName?: string }, call = PERSON_ACTION_CALL) {
        return registry.execute(
            'canvas.moveToView',
            { viewId: 'main', ids, targetViewId: target.targetViewId ?? null, newViewName: target.newViewName ?? null },
            call
        );
    }

    function idsOn(viewId: string): string[] {
        const view = useDocument
            .getState()
            .exportViews()
            .find((candidate) => candidate.id === viewId);
        return view?.kind === 'canvas' ? view.nodes.map((node) => node.id) : [];
    }

    /* Two terminals and a note, with a context line from the note into the second terminal. */
    function board(): { first: string; second: string; notes: string } {
        const first = canvas().addNode('terminal', { x: 0, y: 0 }, { title: 'First' })!;
        const second = canvas().addNode('terminal', { x: 600, y: 0 }, { title: 'Second' })!;
        const notes = canvas().addNode('note', { x: 1200, y: 0 }, { title: 'Notes' })!;
        canvas().addEdge(notes, second);
        return { first, second, notes };
    }

    test('moves without a question when nothing is lost, in one save, and the undo puts it back in another', async () => {
        const { first, notes, second } = board();
        const saving = fakeSaving();
        const registry = createClientActionRegistry(useDocument, { saving });
        const result = await move(registry, [first], { targetViewId: 'release' });

        expectUndoable(result);
        expect(result.output).toMatchObject({ viewId: 'main', view: 'Main', targetViewId: 'release', target: 'Release', created: false, movedIds: [first] });
        expect(result.output.droppedEdges).toEqual({ context: 0, target: 0, origin: 0, other: 0 });
        expect(saving).toMatchObject({ flushes: 1, saves: 1 });
        expect(idsOn('main')).toEqual([second, notes]);
        expect(idsOn('release')).toEqual([first]);

        expect(await registry.undo(result.undoToken, PERSON_ACTION_CALL)).toMatchObject({ status: 'completed' });
        expect(saving.saves).toBe(2);
        expect(idsOn('main')).toEqual([first, second, notes]);
        expect(idsOn('release')).toEqual([]);
    });

    test('asks about a cut line by its kind, and a declined question changes nothing', async () => {
        const { second } = board();
        const saving = fakeSaving();
        const registry = createClientActionRegistry(useDocument, { saving });
        const before = structuredClone(useDocument.getState().exportViews());
        const asked = await move(registry, [second], { targetViewId: 'release' });

        expectQuestion(asked);
        expect(asked.confirmation.title).toBe('Move “Second” to “Release”?');
        expect(asked.confirmation.consequences).toEqual(['1 context line to what stays will be removed: an agent no longer reads the other end.']);
        expect(await registry.confirm(asked.confirmationToken, false, PERSON_ACTION_CALL)).toMatchObject({ status: 'failed' });
        expect(useDocument.getState().exportViews()).toEqual(before);
        expect(saving.saves).toBe(0);

        const again = await move(registry, [second], { targetViewId: 'release' });
        expectQuestion(again);
        const result = await registry.confirm(again.confirmationToken, true, PERSON_ACTION_CALL);
        expect(result).toMatchObject({ status: 'completed', output: { droppedEdges: { context: 1 } } });
        expect(canvas().edges).toEqual([]);
    });

    test('asks again when what the move changes is different by the time it is confirmed', async () => {
        const { first, notes, second } = board();
        const registry = createClientActionRegistry(useDocument, { saving: fakeSaving() });
        const asked = await move(registry, [second], { targetViewId: 'release' });
        expectQuestion(asked);
        canvas().addEdge(first, second);

        expect(await registry.confirm(asked.confirmationToken, true, PERSON_ACTION_CALL)).toMatchObject({
            status: 'failed',
            error: { code: 'consequences-changed' }
        });
        expect(idsOn('main')).toEqual([first, second, notes]);
    });

    test('a new canvas is made in the move, private, and an undo takes it away again', async () => {
        const { first } = board();
        useDocument.getState().setShared('main', true);
        const registry = createClientActionRegistry(useDocument, { saving: fakeSaving() });
        const asked = await move(registry, [first], { newViewName: 'Split off' });

        expectQuestion(asked);
        expect(asked.confirmation.title).toBe('Move “First” to a new canvas “Split off”?');
        expect(asked.confirmation.consequences).toEqual(['The moved items leave the shared project file, so your teammates no longer see them.']);
        const result = await registry.confirm(asked.confirmationToken, true, PERSON_ACTION_CALL);
        expectUndoable(result);
        expect(result.output).toMatchObject({ created: true, target: 'Split off' });
        // A confirm answers any action, so its output is read back as the move's own.
        const made = (result.output as ActionOutput<'canvas.moveToView'>).targetViewId;
        expect(useDocument.getState().views.map((view) => view.id)).toEqual(['main', made, 'release']);
        expect(useDocument.getState().shared).toEqual(['main']);
        expect(useDocument.getState().activeViewId).toBe('main');

        expect(await registry.undo(result.undoToken, PERSON_ACTION_CALL)).toMatchObject({ status: 'completed' });
        expect(useDocument.getState().views.map((view) => view.id)).toEqual(['main', 'release']);
    });

    test('says what going into the shared file means, and refuses a node of another machine there', async () => {
        const { first } = board();
        const remote = canvas().addNode('terminal', { x: 0, y: 800 }, { title: 'Remote', machine: 'other-daemon' })!;
        useDocument.getState().setShared('release', true);
        const registry = createClientActionRegistry(useDocument, { saving: fakeSaving() });

        const asked = await move(registry, [first], { targetViewId: 'release' });
        expectQuestion(asked);
        expect(asked.confirmation.consequences).toEqual(['The moved items go into the shared project file, which your team commits.']);
        expect(await move(registry, [first, remote], { targetViewId: 'release' })).toMatchObject({ status: 'failed', error: { code: 'remote-node-shared' } });
    });

    test('refuses the same canvas, one the project has not got, a hidden one, an id that is not there, and anyone but a person', async () => {
        const { first } = board();
        const registry = createClientActionRegistry(useDocument, { saving: fakeSaving() });
        useDocument.getState().addCanvasView('Peer');
        const peer = useDocument.getState().views.at(-1)!.id;
        useDocument.setState({ views: useDocument.getState().views.map((view) => (view.id === peer ? { ...view, hidden: true } : view)) as never });
        useDocument.getState().setActiveView('main');

        expect(await move(registry, [first], { targetViewId: 'main' })).toMatchObject({ error: { code: 'same-view' } });
        expect(await move(registry, [first], { targetViewId: 'gone' })).toMatchObject({ error: { code: 'unknown-view' } });
        expect(await move(registry, [first], { targetViewId: peer })).toMatchObject({ error: { code: 'hidden-view' } });
        expect(await move(registry, ['ghost'], { targetViewId: 'release' })).toMatchObject({ error: { code: 'unknown-item' } });
        expect(await move(registry, [first], { targetViewId: 'release' }, VOICE_ACTION_CALL)).toMatchObject({ error: { code: 'forbidden-action' } });
        expect(idsOn('release')).toEqual([]);
    });

    test('moves nothing while other edits are on their way, the link is down or a conflict waits', async () => {
        const { first } = board();
        const saving = fakeSaving();
        const registry = createClientActionRegistry(useDocument, { saving });
        for (const [block, code] of [
            ['unsaved', 'project-unsaved'],
            ['offline', 'offline'],
            ['conflict', 'project-conflict']
        ] as const) {
            saving.block = block;
            expect(await move(registry, [first], { targetViewId: 'release' })).toMatchObject({ error: { code } });
        }
        expect(saving.saves).toBe(0);
        expect(idsOn('release')).toEqual([]);
    });

    test('a refused save takes the whole move back, other work kept', async () => {
        const { first, second, notes } = board();
        const registry = createClientActionRegistry(useDocument, {
            saving: fakeSaving(() => ({ status: 'refused', code: 'design-folder-taken', message: 'The folder is taken.' }))
        });
        const before = structuredClone(useDocument.getState().exportViews());

        expect(await move(registry, [first], { newViewName: 'Split off' })).toMatchObject({
            status: 'failed',
            error: { code: 'design-folder-taken', message: 'The folder is taken.' }
        });
        // The canvas made for it goes too: a refused move leaves no empty canvas behind.
        expect(useDocument.getState().exportViews()).toEqual(before);
        expect(idsOn('main')).toEqual([first, second, notes]);
    });

    test('a file another writer moved first is weighed again, never written over', async () => {
        const { first } = board();
        const saving = fakeSaving(() => ({ status: 'conflict' }));
        const registry = createClientActionRegistry(useDocument, { saving });

        expect(await move(registry, [first], { targetViewId: 'release' })).toMatchObject({ error: { code: 'consequences-changed' } });
        expect(saving.saves).toBe(1);
        expect(idsOn('release')).toEqual([]);
    });

    test('a lost answer says the move is unconfirmed and leaves it to the check once the link is back', async () => {
        const { first } = board();
        const registry = createClientActionRegistry(useDocument, { saving: fakeSaving(() => ({ status: 'unknown' })) });

        expect(await move(registry, [first], { targetViewId: 'release' })).toMatchObject({ error: { code: 'move-unconfirmed' } });
        expect(idsOn('release')).toEqual([first]);
    });

    test('an undo still holds after an unrelated change, and is stale once what it puts back moved', async () => {
        const { first, second } = board();
        const registry = createClientActionRegistry(useDocument, { saving: fakeSaving() });
        const kept = await move(registry, [first], { targetViewId: 'release' });
        expectUndoable(kept);
        useDocument.getState().renameNodeOnView('release', first, 'Renamed', 'auto');
        expect(await registry.undo(kept.undoToken, PERSON_ACTION_CALL)).toMatchObject({ status: 'completed' });
        expect(canvas().nodes[first]?.title).toBe('Renamed');

        const stale = await move(registry, [first], { targetViewId: 'release' });
        expectUndoable(stale);
        useDocument.getState().setActiveView('release');
        const release = defaultCanvases.peek('release')!.getState();
        release.select([first]);
        release.moveSelected(40, 0, true);
        release.settleMove();
        expect(await registry.undo(stale.undoToken, PERSON_ACTION_CALL)).toMatchObject({ status: 'failed', error: { code: 'stale-undo' } });
        expect(idsOn('release')).toEqual([first]);
        expect(idsOn('main')).toContain(second);
    });

    test('lands with the top left corner of the pick on the point given, each item as far from it as it was', async () => {
        const { first, second, notes } = board();
        const before = { ...canvas().nodes };
        const registry = createClientActionRegistry(useDocument, { saving: fakeSaving() });
        // Something on the target already, so the place beside it is not where the pick stood.
        expect(await move(registry, [first], { targetViewId: 'release' })).toMatchObject({ status: 'completed' });

        const result = await registry.execute(
            'canvas.moveToView',
            { viewId: 'main', ids: [second, notes], targetViewId: 'release', newViewName: null, at: { x: 320, y: 160 } },
            PERSON_ACTION_CALL
        );
        expect(result).toMatchObject({ status: 'completed' });
        const corner = { x: Math.min(before[second]!.x, before[notes]!.x), y: Math.min(before[second]!.y, before[notes]!.y) };
        const release = useDocument
            .getState()
            .exportViews()
            .find((view) => view.id === 'release');
        expect(release?.kind === 'canvas' && release.nodes.slice(1).map((node) => ({ id: node.id, x: node.x, y: node.y }))).toEqual(
            [second, notes].map((id) => ({ id, x: 320 + before[id]!.x - corner.x, y: 160 + before[id]!.y - corner.y }))
        );
    });

    test('an undo is stale once a canvas of the move was shared, so nothing private goes into the shared file unasked', async () => {
        const { first } = board();
        const saving = fakeSaving();
        const registry = createClientActionRegistry(useDocument, { saving });
        const result = await move(registry, [first], { targetViewId: 'release' });
        expectUndoable(result);
        useDocument.getState().setShared('main', true);

        expect(await registry.undo(result.undoToken, PERSON_ACTION_CALL)).toMatchObject({ status: 'failed', error: { code: 'stale-undo' } });
        expect(idsOn('release')).toEqual([first]);
        expect(saving.saves).toBe(1);
    });

    test('the single node move refuses a group for a person as for Voice, so a group only goes with its question', async () => {
        const { first } = board();
        canvas().select([first]);
        const group = canvas().groupSelection()!;
        const registry = createClientActionRegistry(useDocument, { saving: fakeSaving() });

        for (const call of [VOICE_ACTION_CALL, PERSON_ACTION_CALL]) {
            expect(await registry.execute('node.moveToView', { viewId: 'main', nodeId: group, targetViewId: 'release' }, call)).toMatchObject({
                error: { code: 'node-not-movable' }
            });
        }
        expect(idsOn('release')).toEqual([]);
    });

    describe('as one step of the history of both canvases', () => {
        function step(registry: ActionRegistry<void>, which: 'undo' | 'redo', viewId = 'main') {
            return registry.execute(`history.${which}`, { viewId }, PERSON_ACTION_CALL);
        }

        /* The moves the history of a canvas names, in the order of its steps. */
        function marks(viewId: string, side: 'past' | 'future'): string[] {
            return (defaultCanvases.peek(viewId)?.getState()[side] ?? []).flatMap((entry) => entry.crossMove ?? []);
        }

        function release() {
            return defaultCanvases.peek('release')!.getState();
        }

        /* A node stands on one canvas, whatever was undone or made again. */
        function expectOnOne(id: string, viewId: 'main' | 'release'): void {
            expect(idsOn(viewId)).toContain(id);
            expect(idsOn(viewId === 'main' ? 'release' : 'main')).not.toContain(id);
        }

        test('one undo on the source takes the move back and one redo makes it again, each in a save of its own', async () => {
            const { first, second, notes } = board();
            const saving = fakeSaving();
            const registry = createClientActionRegistry(useDocument, { saving });
            expect(await move(registry, [first], { targetViewId: 'release' })).toMatchObject({ status: 'completed' });
            const [id] = marks('main', 'past');
            expect(id).toBeDefined();

            expect(await step(registry, 'undo')).toMatchObject({ status: 'completed', output: { changed: true } });
            expectOnOne(first, 'main');
            expect(idsOn('main')).toEqual([first, second, notes]);
            expect(saving.saves).toBe(2);
            expect(marks('main', 'past')).toEqual([]);
            expect(marks('main', 'future')).toEqual([id!]);

            expect(await step(registry, 'redo')).toMatchObject({ status: 'completed', output: { changed: true } });
            expectOnOne(first, 'release');
            expect(saving.saves).toBe(3);
            expect(marks('main', 'past')).toEqual([id!]);
            expect(marks('main', 'future')).toEqual([]);

            // Under the move lies what the canvas did before it: the line that was drawn last.
            expect(await step(registry, 'undo')).toMatchObject({ status: 'completed', output: { changed: true } });
            expectOnOne(first, 'main');
            expect(canvas().edges).toHaveLength(1);
            expect(await step(registry, 'undo')).toMatchObject({ status: 'completed', output: { changed: true } });
            expect(canvas().edges).toEqual([]);
            expect(saving.saves).toBe(4);
        });

        test('one undo on the target takes the move back too, once the steps the target made since are undone', async () => {
            const { first } = board();
            useDocument.getState().splitFocused('right', 'release');
            const registry = createClientActionRegistry(useDocument, { saving: fakeSaving() });
            expect(await move(registry, [first], { targetViewId: 'release' })).toMatchObject({ status: 'completed' });
            const added = release().addNode('note', { x: 4000, y: 0 }, { title: 'Later' })!;

            expect(await step(registry, 'undo', 'release')).toMatchObject({ status: 'completed', output: { changed: true } });
            expect(release().nodes[added]).toBeUndefined();
            expectOnOne(first, 'release');

            expect(await step(registry, 'undo', 'release')).toMatchObject({ status: 'completed', output: { changed: true } });
            expectOnOne(first, 'main');
            expect(marks('main', 'past')).toEqual([]);
            expect(marks('main', 'future')).toHaveLength(1);

            // Either canvas makes it again, and the other follows.
            expect(await step(registry, 'redo')).toMatchObject({ status: 'completed', output: { changed: true } });
            expectOnOne(first, 'release');
            expect(marks('release', 'past')).toHaveLength(1);
            expect(marks('release', 'future')).toEqual([]);
        });

        test('a target that stood in no cell takes the move back once it has nothing of its own left to undo', async () => {
            const { first } = board();
            const registry = createClientActionRegistry(useDocument, { saving: fakeSaving() });
            expect(await move(registry, [first], { targetViewId: 'release' })).toMatchObject({ status: 'completed' });
            useDocument.getState().setActiveView('release');
            expect(release().past).toEqual([]);
            const added = release().addNode('note', { x: 4000, y: 0 }, { title: 'Later' })!;

            expect(await step(registry, 'undo', 'release')).toMatchObject({ status: 'completed', output: { changed: true } });
            expect(release().nodes[added]).toBeUndefined();
            expectOnOne(first, 'release');

            expect(await step(registry, 'undo', 'release')).toMatchObject({ status: 'completed', output: { changed: true } });
            expectOnOne(first, 'main');
            expect(marks('release', 'future')).toHaveLength(1);

            // Nothing is left to take back, so the key changes nothing more.
            expect(await step(registry, 'undo', 'release')).toMatchObject({ status: 'completed', output: { changed: false } });
            expectOnOne(first, 'main');
        });

        test('a move that went stale leaves both histories with its refusal, and the key goes on to the step under it', async () => {
            const { first } = board();
            useDocument.getState().splitFocused('right', 'release');
            const registry = createClientActionRegistry(useDocument, { saving: fakeSaving() });
            expect(await move(registry, [first], { targetViewId: 'release' })).toMatchObject({ status: 'completed' });
            release().select([first]);
            release().moveSelected(40, 0, true);
            release().settleMove();

            expect(await step(registry, 'undo')).toMatchObject({ status: 'failed', error: { code: 'stale-undo', details: { crossMove: true } } });
            expectOnOne(first, 'release');
            expect(marks('main', 'past')).toEqual([]);
            expect(marks('release', 'past')).toEqual([]);
            expect(useDocument.getState().crossMoves).toEqual([]);

            expect(await step(registry, 'undo')).toMatchObject({ status: 'completed', output: { changed: true } });
            expect(canvas().edges).toEqual([]);
            expectOnOne(first, 'release');
        });

        test('the undo of the action is that same step, so nothing is taken back twice', async () => {
            const { first } = board();
            const saving = fakeSaving();
            const registry = createClientActionRegistry(useDocument, { saving });
            const byToast = await move(registry, [first], { targetViewId: 'release' });
            expectUndoable(byToast);
            expect(await registry.undo(byToast.undoToken, PERSON_ACTION_CALL)).toMatchObject({ status: 'completed' });
            expect(marks('main', 'past')).toEqual([]);
            expect(marks('main', 'future')).toHaveLength(1);

            // The key now finds the canvas's own step, and the redo key makes the move again.
            expect(await step(registry, 'redo')).toMatchObject({ status: 'completed', output: { changed: true } });
            expectOnOne(first, 'release');

            expect(await step(registry, 'undo')).toMatchObject({ status: 'completed', output: { changed: true } });
            const byKey = await move(registry, [first], { targetViewId: 'release' });
            expectUndoable(byKey);
            expect(await step(registry, 'undo')).toMatchObject({ status: 'completed', output: { changed: true } });
            const saves = saving.saves;
            expect(await registry.undo(byKey.undoToken, PERSON_ACTION_CALL)).toMatchObject({ status: 'failed', error: { code: 'stale-undo' } });
            expect(saving.saves).toBe(saves);
            expectOnOne(first, 'main');
        });

        test('a redo is refused once the move would cut a line nobody was asked about', async () => {
            const { first, notes } = board();
            const registry = createClientActionRegistry(useDocument, { saving: fakeSaving() });
            expect(await move(registry, [first], { targetViewId: 'release' })).toMatchObject({ status: 'completed' });
            expect(await step(registry, 'undo')).toMatchObject({ status: 'completed' });
            // Another writer drew the line, which leaves the redo where a change of this person's own would clear it.
            canvas().applyExternal({
                nodes: [],
                texts: [],
                edges: [{ id: 'drawn-since', from: notes, to: first }],
                removed: { nodes: [], texts: [], edges: [] },
                order: canvas().order,
                layouts: null
            });

            expect(await step(registry, 'redo')).toMatchObject({ status: 'failed', error: { code: 'stale-redo', details: { crossMove: true } } });
            expectOnOne(first, 'main');
            expect(marks('main', 'future')).toEqual([]);
            expect(useDocument.getState().crossMoves).toEqual([]);
        });

        test('a way back the machine could not save keeps the step, so the key takes it again', async () => {
            const { first } = board();
            let away = false;
            const registry = createClientActionRegistry(useDocument, { saving: fakeSaving(() => (away ? { status: 'offline' } : { status: 'saved' })) });
            expect(await move(registry, [first], { targetViewId: 'release' })).toMatchObject({ status: 'completed' });

            away = true;
            expect(await step(registry, 'undo')).toMatchObject({ status: 'failed', error: { code: 'offline' } });
            expectOnOne(first, 'release');
            expect(marks('main', 'past')).toHaveLength(1);

            away = false;
            expect(await step(registry, 'undo')).toMatchObject({ status: 'completed', output: { changed: true } });
            expectOnOne(first, 'main');
        });

        test('a second press while the way back is still being saved does not run it twice', async () => {
            const { first } = board();
            const saving = fakeSaving();
            const registry = createClientActionRegistry(useDocument, { saving });
            expect(await move(registry, [first], { targetViewId: 'release' })).toMatchObject({ status: 'completed' });

            const presses = await Promise.all([step(registry, 'undo'), step(registry, 'undo')]);

            expect(presses).toMatchObject([{ status: 'completed' }, { status: 'completed' }]);
            expect(saving.saves).toBe(2);
            expectOnOne(first, 'main');
            expect(canvas().edges).toHaveLength(1);
        });

        describe('while the save of the move is on its way', () => {
            /* A file that holds every save until the test lets it land, and says when one went out. */
            function slowSaving() {
                const saving = fakeSaving();
                const save = saving.saveWhole;
                const out = Promise.withResolvers<void>();
                const landing = Promise.withResolvers<void>();
                saving.saveWhole = async (change) => {
                    out.resolve();
                    await landing.promise;

                    return save(change);
                };

                return { saving, out: out.promise, land: landing.resolve };
            }

            test('an edit made meanwhile is undone before the move', async () => {
                const { first } = board();
                const { saving, out, land } = slowSaving();
                const registry = createClientActionRegistry(useDocument, { saving });
                const moving = move(registry, [first], { targetViewId: 'release' });
                await out;
                canvas().addText({ x: 900, y: 900 });
                land();
                expect(await moving).toMatchObject({ status: 'completed' });

                expect(await step(registry, 'undo')).toMatchObject({ status: 'completed', output: { changed: true } });
                expect(canvas().texts).toEqual({});
                expectOnOne(first, 'release');

                expect(await step(registry, 'undo')).toMatchObject({ status: 'completed', output: { changed: true } });
                expectOnOne(first, 'main');
            });

            test('an edit made and undone meanwhile can still be made again once the move landed', async () => {
                const { first } = board();
                const { saving, out, land } = slowSaving();
                const registry = createClientActionRegistry(useDocument, { saving });
                const moving = move(registry, [first], { targetViewId: 'release' });
                await out;
                canvas().addText({ x: 900, y: 900 });
                canvas().undo();
                land();
                expect(await moving).toMatchObject({ status: 'completed' });

                expect(await step(registry, 'redo')).toMatchObject({ status: 'completed', output: { changed: true } });
                expect(Object.keys(canvas().texts)).toHaveLength(1);
                expect(canvas()).not.toHaveProperty('emptiedBy');
                expectOnOne(first, 'release');
            });

            test('the undo key leaves the move alone', async () => {
                const { first } = board();
                const { saving, out, land } = slowSaving();
                const registry = createClientActionRegistry(useDocument, { saving });
                const moving = move(registry, [first], { targetViewId: 'release' });
                await out;

                await step(registry, 'undo');
                expectOnOne(first, 'release');

                land();
                expect(await moving).toMatchObject({ status: 'completed' });
                expect(saving.saves).toBe(1);
                expect(marks('main', 'past')).toHaveLength(1);
            });
        });

        test('a move whose save is refused leaves no step, and the redo history as it was', async () => {
            const { first } = board();
            canvas().addText({ x: 900, y: 900 });
            canvas().undo();
            const registry = createClientActionRegistry(useDocument, {
                saving: fakeSaving(() => ({ status: 'refused', code: 'design-folder-taken', message: 'The folder is taken.' }))
            });

            expect(await move(registry, [first], { targetViewId: 'release' })).toMatchObject({ status: 'failed' });

            expect(marks('main', 'past')).toEqual([]);
            expect(canvas().future).toHaveLength(1);
            expect(useDocument.getState().crossMoves).toEqual([]);
            expectOnOne(first, 'main');
        });
    });
});

describe('perform', () => {
    /* Dismissing asks first, refuses an alert that is gone, and answers with the alert otherwise. */
    function dismissing(): ActionRegistry<void> {
        return new ActionRegistry<void>({
            'process.dismissAlert': ({ alertId }, { confirmed }) => {
                if (alertId === 'gone') {
                    throw new ActionRefusal('unknown-alert', 'No such warning.');
                }
                if (!confirmed) {
                    return { confirmation: { title: 'Dismiss?', consequences: [] } };
                }
                return { output: { alertId, kind: 'memory' as const } };
            }
        });
    }

    test('answers the question the person already answered in their own dialog', async () => {
        expect(await performIn(dismissing(), 'process.dismissAlert', { alertId: 'one' }, { confirmed: true })).toEqual({ alertId: 'one', kind: 'memory' });
    });

    test('throws when an action asks a question nobody answered', async () => {
        await expect(performIn(dismissing(), 'process.dismissAlert', { alertId: 'one' })).rejects.toMatchObject({ code: 'confirmation-required' });
    });

    test('throws the refusal with its own code, which a quiet surface catches into null', async () => {
        await expect(performIn(dismissing(), 'process.dismissAlert', { alertId: 'gone' }, { confirmed: true })).rejects.toMatchObject({
            name: 'ActionRefusal',
            code: 'unknown-alert'
        });
        expect(await performIn(dismissing(), 'process.dismissAlert', { alertId: 'gone' }, { confirmed: true }).catch(ignoreRefusal)).toBeNull();
    });
});
