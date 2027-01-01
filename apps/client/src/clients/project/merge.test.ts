import { describe, expect, test } from 'bun:test';
import type { ProjectCanvasView, ProjectChatView, ProjectContent, ProjectNode, ProjectView } from '@ruimte/contracts';
import { carriedByGroups, createCanvasStore } from '@/state/canvas';
import type { CanvasPatch } from '@/state/canvas-model';
import { mergeProject, type ProjectMerge } from './merge';

function node(id: string, patch: Partial<ProjectNode> = {}): ProjectNode {
    return {
        id,
        kind: 'note',
        title: id,
        x: 0,
        y: 0,
        w: 100,
        h: 100,
        ...patch
    };
}

function canvas(id: string, patch: Partial<ProjectCanvasView> = {}): ProjectCanvasView {
    return {
        kind: 'canvas',
        id,
        name: id,
        nodes: [],
        texts: [],
        edges: [],
        layouts: [],
        ...patch
    };
}

function content(views: ProjectView[], patch: Partial<ProjectContent> = {}): ProjectContent {
    return {
        name: 'p',
        color: '#000',
        views,
        ...patch
    };
}

function accepted(merge: ProjectMerge): Extract<ProjectMerge, { ok: true }> {
    if (!merge.ok) {
        throw new Error(`merge refused: ${merge.reason}`);
    }
    return merge;
}

function canvasOf(merge: ProjectMerge, id: string): ProjectCanvasView {
    return accepted(merge).content.views.find((view) => view.id === id) as ProjectCanvasView;
}

describe('what is additive', () => {
    test('a node the daemon added lands beside the edit in progress', () => {
        const base = content([canvas('main', { nodes: [node('a')] })]);
        const mine = content([canvas('main', { nodes: [node('a', { x: 400 }), node('mine')] })]);
        const theirs = content([canvas('main', { nodes: [node('a'), node('agent')] })]);

        const merge = mergeProject(base, mine, theirs);
        // The node this client moved keeps where the person left it, and the one it made stays put.
        expect(canvasOf(merge, 'main').nodes).toEqual([node('a', { x: 400 }), node('mine'), node('agent')]);
        expect(accepted(merge).changes.canvases.main!.nodes).toEqual([node('agent')]);
    });

    test('a text, an edge and a whole view all come over at once', () => {
        const base = content([canvas('main', { nodes: [node('a'), node('b')] })]);
        const mine = base;
        const theirs = content([
            canvas('main', {
                nodes: [node('a'), node('b')],
                texts: [{ id: 't1', x: 0, y: 0, text: 'hi', size: 16 }],
                edges: [{ id: 'e1', from: 'a', to: 'b' }]
            }),
            canvas('second')
        ]);

        const merge = accepted(mergeProject(base, mine, theirs));
        expect(canvasOf(merge, 'main').texts).toHaveLength(1);
        expect(canvasOf(merge, 'main').edges).toEqual([{ id: 'e1', from: 'a', to: 'b' }]);
        expect(merge.changes.views.map((view) => view.id)).toEqual(['second']);
        expect(merge.content.views.map((view) => view.id)).toEqual(['main', 'second']);
    });

    test('a view arrives where the daemon put it, without moving the views this client added itself', () => {
        const base = content([canvas('main'), canvas('last')]);
        const mine = content([canvas('main'), canvas('local'), canvas('last')]);
        const theirs = content([canvas('main'), canvas('agent'), canvas('last')]);

        expect(accepted(mergeProject(base, mine, theirs)).content.views.map((view) => view.id)).toEqual(['main', 'agent', 'local', 'last']);
    });

    test('an incoming document that changed nothing is taken as it is', () => {
        const base = content([canvas('main')]);
        const mine = content([canvas('main', { nodes: [node('mine')] })]);

        const merge = mergeProject(base, mine, base);
        expect(canvasOf(merge, 'main').nodes).toEqual([node('mine')]);
        expect(accepted(merge).changes.canvases).toEqual({});
    });

    test('a node this client already saved does not arrive twice', () => {
        const base = content([canvas('main')]);
        const mine = content([canvas('main', { nodes: [node('a')] })]);
        const theirs = content([canvas('main', { nodes: [node('a'), node('agent')] })]);

        const merge = mergeProject(base, mine, theirs);
        expect(canvasOf(merge, 'main').nodes.map((held) => held.id)).toEqual(['a', 'agent']);
    });

    test('a node put into a collapsed group grows that group and nothing else', () => {
        const group = node('g', { kind: 'group', collapsed: true, memberIds: ['a'] });
        const base = content([canvas('main', { nodes: [group, node('a')] })]);
        const mine = content([canvas('main', { nodes: [{ ...group, x: 900 }, node('a')] })]);
        const theirs = content([canvas('main', { nodes: [{ ...group, memberIds: ['a', 'agent'] }, node('a'), node('agent')] })]);

        const merge = mergeProject(base, mine, theirs);
        expect(canvasOf(merge, 'main').nodes[0]).toEqual({ ...group, x: 900, memberIds: ['a', 'agent'] });
        expect(accepted(merge).changes.canvases.main!.nodes.map((put) => [put.id, put.memberIds])).toEqual([
            ['g', ['a', 'agent']],
            ['agent', undefined]
        ]);
    });

    test('a group folded here and opened there is a conflict', () => {
        const group = node('g', { kind: 'group', memberIds: ['a'] });
        const base = content([canvas('main', { nodes: [{ ...group, collapsed: true, expandedHeight: 400 }, node('a')] })]);
        const mine = content([canvas('main', { nodes: [{ ...group, collapsed: true, expandedHeight: 600 }, node('a')] })]);
        const theirs = content([canvas('main', { nodes: [{ ...group, collapsed: false }, node('a')] })]);

        expect(mergeProject(base, mine, theirs)).toEqual({ ok: false, reason: 'the folding of the node g changed both here and there' });
    });

    test('members dropped into one group here and there all stay in it, and a member taken out on either side goes', () => {
        const group = node('g', { kind: 'group', memberIds: ['a', 'b'] });
        const nodes = [node('a'), node('b'), node('mine'), node('agent')];
        const base = content([canvas('main', { nodes: [group, ...nodes] })]);
        const mine = content([canvas('main', { nodes: [{ ...group, memberIds: ['a', 'b', 'mine'] }, ...nodes] })]);
        const theirs = content([canvas('main', { nodes: [{ ...group, memberIds: ['b', 'agent'] }, ...nodes] })]);

        const merge = mergeProject(base, mine, theirs);
        expect(canvasOf(merge, 'main').nodes[0]!.memberIds).toEqual(['b', 'mine', 'agent']);
        expect(accepted(merge).changes.canvases.main!.nodes.map((put) => put.id)).toEqual(['g']);
    });
});

describe('flags', () => {
    test('each side keeps the flags it set and takes the ones the other side set, and a flag never refuses a merge', () => {
        const base = content([canvas('main')], { flags: { a: 'red', b: 'blue', c: 'green' } });
        const mine = content([canvas('main')], { flags: { a: 'red', b: 'pink', c: 'green', mine: 'lime' } });
        const theirs = content([canvas('main')], { flags: { b: 'sky', c: 'green', there: 'rose' } });

        // Gone there, and untouched here; changed on both sides, where this client's color stands.
        expect(accepted(mergeProject(base, mine, theirs)).content.flags).toEqual({ b: 'pink', c: 'green', mine: 'lime', there: 'rose' });
    });

    test('a document from a machine that keeps no flags reads as one without any', () => {
        const merge = mergeProject(content([canvas('main')]), content([canvas('main')], { flags: { main: 'red' } }), content([canvas('main')]));
        expect(merge.ok && merge.content.flags).toEqual({ main: 'red' });
    });
});

describe('a field this version does not know', () => {
    // A key a newer Ruimte added, which the types do not carry but the runtime keeps.
    const located = (patch: Record<string, unknown>): ProjectNode => node('a', patch as Partial<ProjectNode>);

    test('theirs changes it while mine moves the node, and the result has both', () => {
        const base = content([canvas('main', { nodes: [located({ location: { line: 3 } })] })]);
        const mine = content([canvas('main', { nodes: [located({ location: { line: 3 }, x: 400 })] })]);
        const theirs = content([canvas('main', { nodes: [located({ location: { line: 9 } })] })]);

        const merge = mergeProject(base, mine, theirs);
        expect(canvasOf(merge, 'main').nodes).toEqual([located({ location: { line: 9 }, x: 400 })]);
    });

    test('both sides changing it differently is a conflict', () => {
        const base = content([canvas('main', { nodes: [located({ location: { line: 3 } })] })]);
        const mine = content([canvas('main', { nodes: [located({ location: { line: 5 } })] })]);
        const theirs = content([canvas('main', { nodes: [located({ location: { line: 9 } })] })]);

        expect(mergeProject(base, mine, theirs)).toEqual({ ok: false, reason: 'the location of the node a changed both here and there' });
    });
});

describe('what is a conflict', () => {
    test('a color taken off there while it was made bold here, which would leave a strength without a color', () => {
        const blue = node('a', { kind: 'chat', accent: 'blue' });
        const base = content([canvas('main', { nodes: [blue] })]);
        const bold = content([canvas('main', { nodes: [{ ...blue, accentStrength: 'bold' }] })]);
        const none = content([canvas('main', { nodes: [node('a', { kind: 'chat' })] })]);

        expect(mergeProject(base, bold, none).ok).toBe(false);
        expect(mergeProject(base, none, bold).ok).toBe(false);
    });

    test('both sides moving the same node', () => {
        const base = content([canvas('main', { nodes: [node('a')] })]);
        const mine = content([canvas('main', { nodes: [node('a', { x: 100 })] })]);
        const theirs = content([canvas('main', { nodes: [node('a', { x: 200 })] })]);

        expect(mergeProject(base, mine, theirs)).toEqual({ ok: false, reason: 'the frame of the node a changed both here and there' });
    });

    test('a node deleted there that was edited here', () => {
        const base = content([canvas('main', { nodes: [node('a'), node('b')] })]);
        const mine = content([canvas('main', { nodes: [node('a'), node('b', { title: 'Kept' })] })]);
        const theirs = content([canvas('main', { nodes: [node('a')] })]);

        expect(mergeProject(base, mine, theirs)).toEqual({ ok: false, reason: 'the node b was removed there and changed here' });
    });

    test('a node edited there that was deleted here', () => {
        const base = content([canvas('main', { nodes: [node('a'), node('b')] })]);
        const mine = content([canvas('main', { nodes: [node('a')] })]);
        const theirs = content([canvas('main', { nodes: [node('a'), node('b', { body: 'more' })] })]);

        expect(mergeProject(base, mine, theirs)).toEqual({ ok: false, reason: 'the node b changed there and was removed here' });
    });

    test.each<[string, Partial<ProjectContent>, Partial<ProjectContent>]>([
        ['name', { name: 'mine' }, { name: 'theirs' }],
        ['color', { color: '#111' }, { color: '#fff' }],
        ['icon', { icon: { kind: 'lucide', value: 'star' } }, { icon: { kind: 'lucide', value: 'rocket' } }]
    ])('a project whose %s changed differently here and there', (field, here, there) => {
        const views = [canvas('main')];

        expect(mergeProject(content(views), content(views, here), content(views, there))).toEqual({
            ok: false,
            reason: `the ${field} of the project changed both here and there`
        });
    });

    test('a chat renamed by its first message here, while the daemon lists it there', () => {
        const chat = (fields: Partial<ProjectChatView> = {}): ProjectChatView => ({ kind: 'chat', id: 'chat', name: 'New chat', node: {}, ...fields });
        const base = content([chat({ empty: true })]);
        const mine = content([chat({ empty: true, name: 'Fix the build', titleSource: 'auto' })]);
        const theirs = content([chat()]);

        const merged = mergeProject(base, mine, theirs);

        expect(merged.ok && merged.content.views).toEqual([chat({ name: 'Fix the build', titleSource: 'auto' })]);
    });

    test('a view renamed here and there to different names', () => {
        const base = content([canvas('main'), canvas('notes')]);
        const mine = content([canvas('main'), canvas('notes', { name: 'Thoughts', titleSource: 'user' })]);
        const theirs = content([canvas('main'), canvas('notes', { name: 'Ideas', titleSource: 'user' })]);

        expect(mergeProject(base, mine, theirs)).toEqual({ ok: false, reason: 'the view notes was renamed to "Ideas" there and to "Thoughts" here' });
    });

    test('an image given there lands beside a rename here, and the symbol kept under it comes along', () => {
        const image = { light: { digest: 'a'.repeat(64), ext: 'png' } };
        const drawing = (patch: Partial<ProjectView> = {}): ProjectView => ({ kind: 'drawing', id: 'sketch', name: 'Sketch', ...patch }) as ProjectView;
        const base = content([drawing({ icon: { kind: 'lucide', value: 'rocket' } })]);
        const mine = content([drawing({ name: 'Plan', titleSource: 'user', icon: { kind: 'lucide', value: 'rocket' } })]);
        const theirs = content([drawing({ icon: { kind: 'lucide', value: 'rocket' }, iconImage: image })]);

        const merged = mergeProject(base, mine, theirs);

        expect(merged.ok && merged.content.views).toEqual([
            drawing({ name: 'Plan', titleSource: 'user', icon: { kind: 'lucide', value: 'rocket' }, iconImage: image })
        ]);
    });

    test('a symbol picked here while an image came there is one mark changed on both sides', () => {
        const image = { light: { digest: 'a'.repeat(64), ext: 'png' } };
        const drawing = (patch: Partial<ProjectView> = {}): ProjectView => ({ kind: 'drawing', id: 'sketch', name: 'Sketch', ...patch }) as ProjectView;
        const base = content([drawing()]);
        const mine = content([drawing({ icon: { kind: 'lucide', value: 'star' } })]);
        const theirs = content([drawing({ iconImage: image })]);

        expect(mergeProject(base, mine, theirs)).toEqual({ ok: false, reason: 'the icon of the view sketch changed both here and there' });
    });

    test('a field a newer Ruimte keeps on a canvas comes over with a change there, and goes when they take it away', () => {
        const base = content([canvas('main', { nodes: [node('a')] })]);
        const mine = content([canvas('main', { nodes: [node('a', { x: 40 })] })]);
        const theirs = content([canvas('main', { nodes: [node('a')], cover: { tint: 'blue' } } as Partial<ProjectCanvasView>)]);

        const merged = mergeProject(base, mine, theirs);

        expect(merged.ok && merged.content.views).toEqual([
            canvas('main', { nodes: [node('a', { x: 40 })], cover: { tint: 'blue' } } as Partial<ProjectCanvasView>)
        ]);
        const without = mergeProject(
            theirs,
            { ...mine, views: [canvas('main', { nodes: [node('a', { x: 40 })], cover: { tint: 'blue' } } as Partial<ProjectCanvasView>)] },
            base
        );
        expect(without.ok && without.content.views).toEqual([canvas('main', { nodes: [node('a', { x: 40 })] })]);
    });

    test('an edge into a node this canvas does not have', () => {
        const base = content([canvas('main', { nodes: [node('a'), node('b')] })]);
        // The person deleted b here while the agent drew a line to it.
        const mine = content([canvas('main', { nodes: [node('a')] })]);
        const theirs = content([canvas('main', { nodes: [node('a'), node('b')], edges: [{ id: 'e1', from: 'a', to: 'b' }] })]);

        expect(mergeProject(base, mine, theirs)).toEqual({ ok: false, reason: 'the edge e1 runs to b, which this canvas does not have' });
    });

    test.each<[string, Partial<ProjectCanvasView>]>([
        ['got a node', { nodes: [node('a')] }],
        ['got another name', { name: 'Ideas' }]
    ])('a view removed there that %s here', (_what, patch) => {
        const base = content([canvas('main'), canvas('notes')]);
        const mine = content([canvas('main'), canvas('notes', patch)]);
        const theirs = content([canvas('main')]);

        expect(mergeProject(base, mine, theirs)).toEqual({ ok: false, reason: 'the view notes was removed there and changed here' });
    });

    test('views put in another order here and in a different one there', () => {
        const base = content([canvas('a'), canvas('b'), canvas('c')]);
        const mine = content([canvas('b'), canvas('a'), canvas('c')]);
        const theirs = content([canvas('a'), canvas('c'), canvas('b')]);

        expect(mergeProject(base, mine, theirs)).toEqual({ ok: false, reason: 'the views were put in another order both here and there' });
    });

    // Merged, this client's order would undo the move without a word.
    test('a new view both sides have, which the other moved since', () => {
        const base = content([canvas('main')]);
        const mine = content([canvas('main'), canvas('new')]);
        const theirs = content([canvas('new'), canvas('main')]);

        expect(mergeProject(base, mine, theirs)).toEqual({ ok: false, reason: 'the view new arrived, and this client already has one with that id' });
    });

    test('a standalone view that holds something else here and there', () => {
        const browser = (url: string): ProjectView => ({ kind: 'browser', id: 'b1', name: 'Docs', url });
        const [base, mine, theirs] = ['https://a', 'https://b', 'https://c'].map((url) => content([canvas('main'), browser(url)]));

        expect(mergeProject(base!, mine!, theirs!)).toEqual({ ok: false, reason: 'the view b1 changed both here and there' });
    });

    test('arrangements changed differently here and there', () => {
        const base = content([canvas('main', { layouts: [{ name: 'wide', nodes: {}, texts: {} }] })]);
        const mine = content([canvas('main', { layouts: [{ name: 'tall', nodes: {}, texts: {} }] })]);
        const theirs = content([canvas('main', { layouts: [] })]);

        expect(mergeProject(base, mine, theirs)).toEqual({ ok: false, reason: 'the arrangements of view main changed both here and there' });
    });
});

describe('what another client changed on a canvas', () => {
    const patchOf = (merge: ProjectMerge, id: string): CanvasPatch => accepted(merge).changes.canvases[id]!;

    test('a moved node lands beside an edit here', () => {
        const base = content([canvas('main', { nodes: [node('a'), node('b')] })]);
        const mine = content([canvas('main', { nodes: [node('a'), node('b', { title: 'Mine' })] })]);
        const theirs = content([canvas('main', { nodes: [node('a', { x: 240, y: 80 }), node('b')] })]);

        const merge = mergeProject(base, mine, theirs);
        expect(canvasOf(merge, 'main').nodes).toEqual([node('a', { x: 240, y: 80 }), node('b', { title: 'Mine' })]);
        expect(patchOf(merge, 'main').nodes).toEqual([node('a', { x: 240, y: 80 })]);
    });

    test('a node under the hand keeps its place here, and the canvas hears where the other side put it', () => {
        const base = content([canvas('main', { nodes: [node('a'), node('b')] })]);
        const mine = content([canvas('main', { nodes: [node('a', { x: 80 }), node('b')] })]);
        const theirs = content([canvas('main', { nodes: [node('a', { x: 240 }), node('b')] })]);

        const merge = mergeProject(base, mine, theirs, new Set(['a', 'b']));
        expect(canvasOf(merge, 'main').nodes).toEqual([node('a', { x: 80 }), node('b')]);
        expect(patchOf(merge, 'main')).toMatchObject({ nodes: [], placedThere: { a: { x: 240, y: 0, w: 100, h: 100 } } });
    });

    test('a node under the hand the other side left alone takes nothing in', () => {
        const base = content([canvas('main', { nodes: [node('a'), node('b')] })]);
        const mine = content([canvas('main', { nodes: [node('a', { x: 80 }), node('b')] })]);
        const theirs = content([canvas('main', { nodes: [node('a'), node('b')] }), canvas('other')]);

        expect(accepted(mergeProject(base, mine, theirs, new Set(['a']))).changes.canvases).toEqual({});
    });

    test('a retitled node keeps the frame this client gave it', () => {
        const base = content([canvas('main', { nodes: [node('a')] })]);
        const mine = content([canvas('main', { nodes: [node('a', { x: 400 })] })]);
        const theirs = content([canvas('main', { nodes: [node('a', { title: 'Build', titleSource: 'user' })] })]);

        const merge = mergeProject(base, mine, theirs);
        expect(canvasOf(merge, 'main').nodes).toEqual([node('a', { x: 400, title: 'Build', titleSource: 'user' })]);
        expect(patchOf(merge, 'main').nodes).toEqual([node('a', { x: 400, title: 'Build', titleSource: 'user' })]);
    });

    test('a field dropped there is dropped here', () => {
        const base = content([canvas('main', { nodes: [node('a', { accent: 'red' })] })]);
        const theirs = content([canvas('main', { nodes: [node('a')] })]);

        const put = patchOf(mergeProject(base, base, theirs), 'main').nodes[0]!;
        expect('accent' in put && put.accent === undefined).toBe(true);
    });

    test('a deleted node goes, with the edge the other side deleted along with it', () => {
        const base = content([canvas('main', { nodes: [node('a'), node('b')], edges: [{ id: 'e1', from: 'a', to: 'b' }] })]);
        const theirs = content([canvas('main', { nodes: [node('a')] })]);

        const merge = mergeProject(base, base, theirs);
        expect(canvasOf(merge, 'main').nodes).toEqual([node('a')]);
        expect(canvasOf(merge, 'main').edges).toEqual([]);
        expect(patchOf(merge, 'main').removed).toEqual({ nodes: ['b'], texts: [], edges: ['e1'] });
    });

    test('an edited text', () => {
        const text = { id: 't1', x: 0, y: 0, text: 'hi', size: 16 };
        const base = content([canvas('main', { texts: [text] })]);
        const theirs = content([canvas('main', { texts: [{ ...text, text: 'hello' }] })]);

        const merge = mergeProject(base, base, theirs);
        expect(canvasOf(merge, 'main').texts).toEqual([{ ...text, text: 'hello' }]);
        expect(patchOf(merge, 'main').texts).toEqual([{ ...text, text: 'hello' }]);
    });

    test('an added and a deleted edge', () => {
        const nodes = [node('a'), node('b'), node('c')];
        const base = content([canvas('main', { nodes, edges: [{ id: 'e1', from: 'a', to: 'b' }] })]);
        const theirs = content([canvas('main', { nodes, edges: [{ id: 'e2', from: 'b', to: 'c' }] })]);

        const merge = mergeProject(base, base, theirs);
        expect(canvasOf(merge, 'main').edges).toEqual([{ id: 'e2', from: 'b', to: 'c' }]);
        expect(patchOf(merge, 'main').edges).toEqual([{ id: 'e2', from: 'b', to: 'c' }]);
        expect(patchOf(merge, 'main').removed.edges).toEqual(['e1']);
    });

    test('a node dragged here while another node moved there', () => {
        const base = content([canvas('main', { nodes: [node('a'), node('b')] })]);
        const mine = content([canvas('main', { nodes: [node('a', { x: 37, y: 12 }), node('b')] })]);
        const theirs = content([canvas('main', { nodes: [node('a'), node('b', { x: 500 })] })]);

        const merge = mergeProject(base, mine, theirs, new Set(['a']));
        expect(canvasOf(merge, 'main').nodes).toEqual([node('a', { x: 37, y: 12 }), node('b', { x: 500 })]);
    });

    test('a node under the hand here keeps its frame when it moved there too, and takes the rest', () => {
        const base = content([canvas('main', { nodes: [node('a')] })]);
        const mine = content([canvas('main', { nodes: [node('a', { x: 37 })] })]);
        const theirs = content([canvas('main', { nodes: [node('a', { x: 200, title: 'Renamed' })] })]);

        const merge = mergeProject(base, mine, theirs, new Set(['a']));
        expect(canvasOf(merge, 'main').nodes).toEqual([node('a', { x: 37, title: 'Renamed' })]);
    });

    test('a node brought to the front there, when this client kept the stacking', () => {
        const base = content([canvas('main', { nodes: [node('a'), node('b')] })]);
        const mine = content([canvas('main', { nodes: [node('a'), node('b'), node('mine')] })]);
        const theirs = content([canvas('main', { nodes: [node('b'), node('a')] })]);

        const merge = mergeProject(base, mine, theirs);
        expect(canvasOf(merge, 'main').nodes.map((held) => held.id)).toEqual(['b', 'a', 'mine']);
        expect(patchOf(merge, 'main').order).toEqual(['b', 'a', 'mine']);
    });

    test('an arrangement saved there', () => {
        const base = content([canvas('main')]);
        const layouts = [{ name: 'wide', nodes: {}, texts: {} }];
        const theirs = content([canvas('main', { layouts })]);

        expect(patchOf(mergeProject(base, base, theirs), 'main').layouts).toEqual(layouts);
    });
});

describe('what another client changed about the list', () => {
    const ids = (merge: ProjectMerge): string[] => accepted(merge).content.views.map((view) => view.id);

    test('a view renamed there lands beside a node added here', () => {
        const base = content([canvas('main'), canvas('notes')]);
        const mine = content([canvas('main', { nodes: [node('a')] }), canvas('notes')]);
        const theirs = content([canvas('main'), canvas('notes', { name: 'Ideas', titleSource: 'user' })]);

        const merge = mergeProject(base, mine, theirs);
        expect(canvasOf(merge, 'notes')).toEqual(canvas('notes', { name: 'Ideas', titleSource: 'user' }));
        expect(canvasOf(merge, 'main').nodes.map((item) => item.id)).toEqual(['a']);
        expect(merge.ok && merge.changes).toEqual({ views: [], canvases: {} });
    });

    test('the same rename on both sides is no conflict', () => {
        const base = content([canvas('main')]);
        const renamed = content([canvas('main', { name: 'Board', titleSource: 'user' })]);

        expect(canvasOf(mergeProject(base, renamed, renamed), 'main').name).toBe('Board');
    });

    test('a standalone view renamed there takes the name and keeps what it holds', () => {
        const base = content([canvas('main'), { kind: 'browser', id: 'b1', name: 'Docs', url: 'https://a' }]);
        const theirs = content([canvas('main'), { kind: 'browser', id: 'b1', name: 'Reference', titleSource: 'user', url: 'https://a' }]);

        const merge = mergeProject(base, base, theirs);
        expect(merge.ok && merge.content.views[1]).toEqual({ kind: 'browser', id: 'b1', name: 'Reference', titleSource: 'user', url: 'https://a' });
    });

    test('a page a browser view went to there is taken under the name it got here', () => {
        const base = content([{ kind: 'browser', id: 'b1', name: 'Docs', url: 'https://a' }]);
        const mine = content([{ kind: 'browser', id: 'b1', name: 'Reference', titleSource: 'user', url: 'https://a' }]);
        const theirs = content([{ kind: 'browser', id: 'b1', name: 'Docs', url: 'https://b' }]);

        expect(accepted(mergeProject(base, mine, theirs)).content.views).toEqual([
            { kind: 'browser', id: 'b1', name: 'Reference', titleSource: 'user', url: 'https://b' }
        ]);
    });

    test('a color picked there lands beside a name given here', () => {
        const views = [canvas('main')];
        const merge = mergeProject(content(views), content(views, { name: 'mine' }), content(views, { color: '#fff' }));

        expect(accepted(merge).content).toMatchObject({ name: 'mine', color: '#fff' });
    });

    test('a view removed there goes, beside a new order and a node added here', () => {
        const base = content([canvas('main'), canvas('notes'), canvas('third')]);
        const mine = content([canvas('third'), canvas('notes'), canvas('main', { nodes: [node('a')] })]);
        const theirs = content([canvas('main'), canvas('third')]);

        const merge = mergeProject(base, mine, theirs);
        expect(ids(merge)).toEqual(['third', 'main']);
        expect(canvasOf(merge, 'main').nodes).toEqual([node('a')]);
    });

    test('a view removed on both sides is no conflict', () => {
        const base = content([canvas('main'), canvas('notes')]);
        const removed = content([canvas('main')]);

        expect(ids(mergeProject(base, removed, removed))).toEqual(['main']);
    });

    test('a new order there is taken when this client kept the old one, and its own new view stays behind the one it followed', () => {
        const base = content([canvas('main'), canvas('notes')]);
        const mine = content([canvas('main'), canvas('mine'), canvas('notes')]);
        const theirs = content([canvas('notes'), canvas('main')]);

        expect(ids(mergeProject(base, mine, theirs))).toEqual(['notes', 'main', 'mine']);
    });

    test('a new order there with a new view at the top', () => {
        const base = content([canvas('main'), canvas('notes')]);
        const theirs = content([canvas('third'), canvas('notes'), canvas('main')]);

        expect(ids(mergeProject(base, base, theirs))).toEqual(['third', 'notes', 'main']);
    });

    test('a new order here stays when there only a view was added', () => {
        const base = content([canvas('main'), canvas('notes')]);
        const mine = content([canvas('notes'), canvas('main')]);
        const theirs = content([canvas('main'), canvas('notes'), canvas('third')]);

        expect(ids(mergeProject(base, mine, theirs))).toEqual(['notes', 'third', 'main']);
    });

    test('the same new order on both sides is no conflict', () => {
        const base = content([canvas('main'), canvas('notes')]);
        const moved = content([canvas('notes'), canvas('main')]);

        expect(ids(mergeProject(base, moved, moved))).toEqual(['notes', 'main']);
    });
});

describe('what went through JSON', () => {
    test('a key that is absent and one that is undefined are the same node', () => {
        const base = content([canvas('main', { nodes: [{ ...node('a'), titleSource: undefined, accent: undefined }] })]);
        const theirs = content([canvas('main', { nodes: [node('a'), node('agent')] })]);

        accepted(mergeProject(base, base, theirs));
    });
});

describe('what a newer Ruimte wrote', () => {
    const hologram: ProjectNode = {
        id: 'holo',
        kind: 'unknown',
        title: 'Hologram',
        x: 0,
        y: 0,
        w: 100,
        h: 100,
        raw: { kind: 'hologram', id: 'holo', title: 'Hologram', x: 0, y: 0, w: 100, h: 100, beam: { lumens: [1, 2] } }
    };
    const timeline: ProjectView = { kind: 'unknown', id: 'timeline', name: 'Flow', raw: { kind: 'timeline', id: 'timeline', name: 'Flow', tracks: [] } };

    test('a node and a view of an unknown kind stay where they are when the daemon adds something', () => {
        const base = content([canvas('main', { nodes: [node('a'), hologram] }), timeline]);
        const mine = content([canvas('main', { nodes: [node('a', { x: 400 }), hologram] }), timeline]);
        const theirs = content([canvas('main', { nodes: [node('a'), hologram, node('agent')] }), timeline]);

        const merge = mergeProject(base, mine, theirs);
        expect(canvasOf(merge, 'main').nodes).toEqual([node('a', { x: 400 }), hologram, node('agent')]);
        expect(accepted(merge).content.views[1]).toEqual(timeline);
    });
});

describe('beside a Ruimte that reads open groups off positions', () => {
    /* What 0.29 writes: an open group without members, and a fold that names what stands in the frame. */
    const frame = (patch: Partial<ProjectNode> = {}): ProjectNode => node('g', { kind: 'group', w: 1000, h: 800, ...patch });
    const folded = (memberIds: string[]): ProjectNode => frame({ collapsed: true, h: 40, expandedHeight: 800, memberIds });
    const reopened = (): ProjectNode => frame({ collapsed: false });
    const members = [node('a', { x: 100, y: 100 }), node('b', { x: 400, y: 100 }), node('d', { x: 100, y: 400 })];

    function heldBy(merge: ProjectMerge): Record<string, string[]> {
        const nodes = Object.fromEntries(canvasOf(merge, 'main').nodes.map((entry) => [entry.id, entry]));
        const groups = Object.values(nodes).filter((entry) => entry.kind === 'group');
        return Object.fromEntries(groups.map((entry) => [entry.id, [...carriedByGroups(nodes, {}, [entry.id])].sort()]));
    }

    test('a group folded and opened there keeps the members this client wrote out, and the one it dropped in', () => {
        const base = content([canvas('main', { nodes: [frame({ memberIds: ['a', 'b'] }), ...members] })]);
        const mine = content([canvas('main', { nodes: [frame({ memberIds: ['a', 'b', 'd'] }), ...members] })]);
        const theirs = content([canvas('main', { nodes: [reopened(), ...members] })]);

        const merge = mergeProject(base, mine, theirs);

        expect(canvasOf(merge, 'main').nodes[0]).toEqual(frame({ collapsed: false, memberIds: ['a', 'b', 'd'] }));
    });

    test('a group folded there by what stands in it takes in what this client dropped in meanwhile', () => {
        const base = content([canvas('main', { nodes: [frame({ memberIds: ['a', 'b'] }), ...members] })]);
        const mine = content([canvas('main', { nodes: [frame({ memberIds: ['a', 'b', 'd'] }), ...members] })]);
        const theirs = content([canvas('main', { nodes: [folded(['a', 'b']), ...members] })]);

        const merge = mergeProject(base, mine, theirs);

        expect(canvasOf(merge, 'main').nodes[0]).toEqual(folded(['a', 'b', 'd']));
    });

    test('a group opened there that this client never wrote out reads its members off the frame again', () => {
        const base = content([canvas('main', { nodes: [folded(['a', 'b']), ...members] })]);
        const theirs = content([canvas('main', { nodes: [reopened(), ...members] })]);

        const merge = mergeProject(base, base, theirs);

        expect(heldBy(merge)).toEqual({ g: ['a', 'b', 'd'] });
    });

    test('a node moved there keeps its move beside members written out here, with no conflict', () => {
        const outside = node('d', { x: 3000, y: 0 });
        const base = content([canvas('main', { nodes: [frame(), members[0]!, members[1]!, outside] })]);
        const mine = content([canvas('main', { nodes: [frame({ memberIds: ['a', 'b'] }), members[0]!, members[1]!, outside] })]);
        const theirs = content([canvas('main', { nodes: [frame(), ...members] })]);

        const merge = mergeProject(base, mine, theirs);

        expect(canvasOf(merge, 'main').nodes.find((entry) => entry.id === 'd')).toEqual(members[2]);
        expect(canvasOf(merge, 'main').nodes[0]!.memberIds).toEqual(['a', 'b']);
    });

    test('nested groups written out here and folded there hold each other in one direction only', () => {
        const inner = node('inner', { kind: 'group', x: 500, y: 300, w: 400, h: 400 });
        const deep = node('deep', { x: 600, y: 400 });
        const view = canvas('main', { nodes: [frame(), inner, deep, ...members] });
        const store = createCanvasStore();
        store.getState().loadView(view, null);
        store.getState().select(['d']);
        store.getState().moveSelected(16, 0, true);
        store.getState().settleMove();
        const theirsInner = { ...inner, collapsed: true, h: 40, expandedHeight: 400, memberIds: ['deep'] };

        const merge = mergeProject(
            content([view]),
            content([{ ...view, ...store.getState().exportContent() }]),
            content([canvas('main', { nodes: [frame(), theirsInner, deep, ...members] })])
        );

        expect(heldBy(merge)).toEqual({ g: ['a', 'b', 'd', 'deep', 'inner'], inner: ['deep'] });
        expect(canvasOf(merge, 'main').nodes[1]).toMatchObject({ collapsed: true, memberIds: ['deep'] });
    });
});
