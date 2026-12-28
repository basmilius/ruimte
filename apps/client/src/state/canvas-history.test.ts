import { describe, expect, test } from 'bun:test';
import type { ProjectCanvasView } from '@ruimte/contracts';
import { createCanvasStore, type CanvasNode } from './canvas';
import type { CanvasPatch } from './canvas-model';

function note(id: string, x: number, extra: Partial<CanvasNode> = {}): CanvasNode {
    return { id, kind: 'note', title: id, body: '', x, y: 0, w: 200, h: 100, ...extra };
}

function group(id: string, x: number, memberIds: string[]): CanvasNode {
    return { ...note(id, x), kind: 'group', w: 400, h: 400, memberIds, ...(memberIds.length === 0 ? { membersListed: true } : {}) };
}

function editorWith(nodes: CanvasNode[], more: Partial<ProjectCanvasView> = {}) {
    const editor = createCanvasStore();
    editor.getState().loadView({ kind: 'canvas', id: 'main', name: 'Main', nodes, texts: [], edges: [], layouts: [], ...more }, null);

    return editor;
}

type Editor = ReturnType<typeof editorWith>;

function move(editor: Editor, id: string, dx: number): void {
    editor.getState().select([id]);
    editor.getState().moveSelected(dx, 0, true);
    editor.getState().settleMove();
}

/* The nodes as another writer left them, each with only some of its fields changed. */
function changedElsewhere(editor: Editor, changes: Record<string, Partial<CanvasNode>>): void {
    const { nodes, order } = editor.getState();
    const patch: CanvasPatch = {
        nodes: Object.entries(changes).map(([id, change]) => ({ ...nodes[id]!, ...change })),
        texts: [],
        edges: [],
        removed: { nodes: [], texts: [], edges: [] },
        order,
        layouts: null
    };

    editor.getState().applyExternal(patch);
}

describe('an undo leaves what changed since without a step of its own', () => {
    test('the words typed in a note that was moved, on the way back and again', () => {
        const editor = editorWith([note('memo', 0)]);
        move(editor, 'memo', 80);
        editor.getState().updateNode('memo', { body: 'Typed' });

        editor.getState().undo();
        expect(editor.getState().nodes.memo).toMatchObject({ x: 0, body: 'Typed' });

        editor.getState().updateNode('memo', { body: 'Typed more' });
        editor.getState().redo();
        expect(editor.getState().nodes.memo).toMatchObject({ x: 80, body: 'Typed more' });
    });

    test('a title, a worktree, the words of a text, the label of a line and a saved layout', () => {
        const editor = editorWith([note('memo', 0), group('frame', 400, [])], {
            texts: [{ id: 'label', x: 0, y: 400, text: 'Old', size: 18 }],
            edges: [{ id: 'edge', from: 'memo', to: 'label' }]
        });
        move(editor, 'memo', 80);
        editor.getState().renameNode('memo', 'Plan');
        editor.getState().setGroupWorktree('frame', { path: '/w', branch: 'b' });
        editor.getState().updateText('label', 'New');
        editor.getState().setEdgeLabel('edge', 'reads');
        editor.getState().saveLayout('work');

        editor.getState().undo();

        expect(editor.getState().nodes).toMatchObject({ memo: { x: 0, title: 'Plan', titleSource: 'user' }, frame: { worktree: { branch: 'b' } } });
        expect(editor.getState().texts.label!.text).toBe('New');
        expect(editor.getState().edges[0]!.label).toBe('reads');
        expect(editor.getState().layouts.map((layout) => layout.name)).toEqual(['work']);
    });

    test('and an undoable change of the same field still goes back to what it replaced', () => {
        const editor = editorWith([note('memo', 0)]);
        editor.getState().updateNode('memo', { body: 'Typed. ' });
        move(editor, 'memo', 80);
        editor.getState().updateNode('memo', { body: 'Typed. Dictated.' }, true);
        editor.getState().updateNode('memo', { body: 'Typed. Dictated. More.' });

        editor.getState().undo();
        expect(editor.getState().nodes.memo).toMatchObject({ x: 80, body: 'Typed. ' });

        editor.getState().undo();
        expect(editor.getState().nodes.memo).toMatchObject({ x: 0, body: 'Typed. ' });
    });

    test('what another writer changed, but not over the place a person gave the same node', () => {
        const editor = editorWith([note('mine', 0), note('other', 400)]);
        move(editor, 'mine', 80);
        changedElsewhere(editor, { mine: { x: 1200, y: 600, body: 'From an agent' }, other: { x: 800 } });

        editor.getState().undo();

        expect(editor.getState().nodes).toMatchObject({ mine: { x: 0, y: 0, body: 'From an agent' }, other: { x: 800 } });
    });

    test('a node another writer folded after a person made it taller, which stays whole', () => {
        const editor = editorWith([note('memo', 0)]);
        editor.getState().setResizing('memo');
        editor.getState().resizeNode('memo', { x: 0, y: 0, w: 200, h: 300 });
        editor.getState().setResizing(null);
        changedElsewhere(editor, { memo: { collapsed: true, expandedHeight: 300, h: 40 } });

        editor.getState().undo();

        expect(editor.getState().nodes.memo!.h).toBe(100);
        expect(editor.getState().nodes.memo!.collapsed).toBeUndefined();
    });

    test('a change of another writer during a move that is taken back', () => {
        const editor = editorWith([note('mine', 0), note('other', 400)]);
        editor.getState().select(['mine']);
        editor.getState().moveSelected(80, 0, true);
        changedElsewhere(editor, { mine: { body: 'From an agent' } });
        editor.getState().takeBackMove();

        expect(editor.getState().nodes.mine).toMatchObject({ x: 0, body: 'From an agent' });
        expect(editor.getState().past).toHaveLength(0);
    });
});

describe('an undo after another writer put things in other groups', () => {
    test('leaves them there', () => {
        const editor = editorWith([group('from', 0, ['a', 'b']), group('to', 1000, []), note('a', 40), note('b', 40), note('free', 3000)]);
        move(editor, 'free', 80);
        changedElsewhere(editor, { from: { memberIds: ['b'] }, to: { memberIds: ['a'], membersListed: undefined } });

        editor.getState().undo();

        expect(editor.getState().nodes.from!.memberIds).toEqual(['b']);
        expect(editor.getState().nodes.to!.memberIds).toEqual(['a']);
    });

    test('never puts a node in two groups when a person moved it first', () => {
        const editor = editorWith([group('from', 0, ['a']), group('to', 1000, []), group('last', 2000, []), note('a', 40), note('b', 3000)]);
        move(editor, 'a', 1000);
        expect(editor.getState().nodes.to!.memberIds).toEqual(['a']);
        changedElsewhere(editor, { to: { memberIds: ['b'] }, last: { memberIds: ['a'], membersListed: undefined } });

        editor.getState().undo();

        expect(editor.getState().nodes.from!.memberIds).toEqual(['a']);
        expect(editor.getState().nodes.to!.memberIds).toEqual(['b']);
        expect(editor.getState().nodes.last!.memberIds).toEqual([]);
    });

    test('names no node the step did not have yet', () => {
        const editor = editorWith([group('frame', 0, ['a']), note('a', 40)]);
        const made = editor.getState().addNode('note', { x: 3000, y: 0 })!;
        changedElsewhere(editor, { frame: { memberIds: ['a', made] } });

        editor.getState().undo();
        expect(editor.getState().nodes.frame!.memberIds).toEqual(['a']);

        editor.getState().redo();
        expect(editor.getState().nodes.frame!.memberIds).toEqual(['a', made]);
    });
});

describe('a press on a resize handle', () => {
    test('without a drag makes no step and keeps the redo history', () => {
        const editor = editorWith([group('frame', 0, ['out']), note('out', 380)]);
        move(editor, 'out', 80);
        editor.getState().undo();
        const { nodes, past, future } = editor.getState();
        expect(future).toHaveLength(1);

        editor.getState().setResizing('out');
        editor.getState().resizeNode('out', { x: 380, y: 0, w: 200, h: 100 });
        editor.getState().setResizing(null);

        expect(editor.getState()).toMatchObject({ resizing: null, resizeHomes: null });
        expect(editor.getState().nodes).toBe(nodes);
        expect(editor.getState().past).toBe(past);
        expect(editor.getState().future).toBe(future);
    });

    test('with a drag makes one step, however many moves it takes', () => {
        const editor = editorWith([note('memo', 0)]);
        editor.getState().setResizing('memo');
        editor.getState().resizeNode('memo', { x: 0, y: 0, w: 300, h: 100 });
        editor.getState().resizeNode('memo', { x: 0, y: 0, w: 400, h: 100 });
        editor.getState().setResizing(null);
        expect(editor.getState().past).toHaveLength(1);

        editor.getState().undo();

        expect(editor.getState().nodes.memo!.w).toBe(200);
    });
});

describe('leaving a text', () => {
    const labeled = () => editorWith([note('memo', 0)], { texts: [{ id: 'label', x: 0, y: 400, text: 'Old', size: 18 }] });

    test('with nothing in it takes it off, and one undo brings it back with its words', () => {
        const editor = labeled();
        editor.getState().setEditingText('label');
        editor.getState().commitText('label', '');
        expect(editor.getState().texts).toEqual({});
        expect(editor.getState().editingTextId).toBeNull();

        editor.getState().undo();

        expect(editor.getState().texts.label!.text).toBe('Old');
    });

    test('that was just placed leaves no step and keeps the redo history, a style picked meanwhile included', () => {
        const editor = labeled();
        move(editor, 'memo', 80);
        editor.getState().undo();
        const id = editor.getState().addText({ x: 800, y: 800 });
        editor.getState().styleText(id, { bold: true });
        editor.getState().commitText(id, '');

        expect(Object.keys(editor.getState().texts)).toEqual(['label']);
        expect(editor.getState().past).toHaveLength(0);

        editor.getState().redo();

        expect(editor.getState().nodes.memo!.x).toBe(80);
    });

    test('that was just placed with words in it is one step, and nothing is left to redo', () => {
        const editor = labeled();
        move(editor, 'memo', 80);
        editor.getState().undo();
        const id = editor.getState().addText({ x: 800, y: 800 });
        editor.getState().commitText(id, 'Milestone');

        expect(editor.getState().future).toHaveLength(0);
        expect(editor.getState().past).toHaveLength(1);

        editor.getState().undo();
        expect(Object.keys(editor.getState().texts)).toEqual(['label']);

        editor.getState().redo();
        expect(editor.getState().texts[id]!.text).toBe('Milestone');
    });

    test('a redo while a new text has no words yet drops that text first', () => {
        const editor = labeled();
        move(editor, 'memo', 80);
        editor.getState().undo();
        editor.getState().addText({ x: 800, y: 800 });

        editor.getState().redo();
        expect(editor.getState().nodes.memo!.x).toBe(80);

        editor.getState().undo();
        expect(Object.keys(editor.getState().texts)).toEqual(['label']);
        expect(editor.getState().past).toHaveLength(0);
    });
});
