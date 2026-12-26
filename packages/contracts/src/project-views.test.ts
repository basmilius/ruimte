import { describe, expect, test } from 'bun:test';
import { duplicateIdIn } from './project-migrate.ts';
import {
    contentRect,
    edgeKindCounts,
    edgeKindOf,
    idsInViews,
    itemsMoveEffects,
    offsetBesideContent,
    sessionNodesOfView,
    withDuplicatedView,
    withMovedView,
    withNodeAsView,
    withRenamedView,
    withView,
    withViewAsNode,
    withItemsOnView,
    withViewIcon,
    withViewImage,
    withoutView
} from './project-views.ts';
import { ProjectDocumentSchema, ProjectViewSchema, type ProjectCanvasView, type ProjectView } from './project.ts';

function node(id: string, kind: ProjectCanvasView['nodes'][number]['kind'] = 'terminal'): ProjectCanvasView['nodes'][number] {
    return {
        id,
        kind,
        title: id,
        x: 0,
        y: 0,
        w: 100,
        h: 80
    };
}

function canvas(id: string, nodes: ProjectCanvasView['nodes'] = []): ProjectCanvasView {
    return {
        kind: 'canvas',
        id,
        name: id,
        nodes,
        texts: [],
        edges: [],
        layouts: []
    };
}

// A fresh id per call, so a duplicate is checked on its shape rather than on a counter's state.
function ids(): (prefix: string) => string {
    let counter = 0;
    return (prefix) => {
        counter += 1;
        return `${prefix}-${counter}`;
    };
}

describe('adding a view', () => {
    test('lands last, or right under the view it names', () => {
        const views = [canvas('a'), canvas('b')];
        expect(withView(views, canvas('c')).map((view) => view.id)).toEqual(['a', 'b', 'c']);
        expect(withView(views, canvas('c'), 'a').map((view) => view.id)).toEqual(['a', 'c', 'b']);
        // An id nobody has is the same as naming nothing: the view still lands.
        expect(withView(views, canvas('c'), 'gone').map((view) => view.id)).toEqual(['a', 'b', 'c']);
    });

    test('every id of the project is in one namespace, nodes and texts included', () => {
        const views: ProjectView[] = [
            { ...canvas('a', [node('n1')]), texts: [{ id: 't1', x: 0, y: 0, text: 'hi', size: 16 }], edges: [{ id: 'e1', from: 'n1', to: 't1' }] },
            { kind: 'separator', id: 'sep' }
        ];
        expect([...idsInViews(views)].sort()).toEqual(['a', 'e1', 'n1', 'sep', 't1']);
    });
});

describe('renaming', () => {
    test('sets the source, so nothing the view hosts renames over it', () => {
        expect(withRenamedView([canvas('a')], 'a', 'Board')![0]).toMatchObject({ name: 'Board', titleSource: 'user' });
    });

    test('a rename that changes nothing is no change at all', () => {
        const views: ProjectView[] = [{ ...canvas('a'), name: 'Board', titleSource: 'user' }];
        expect(withRenamedView(views, 'a', 'Board')).toBeNull();
        expect(withRenamedView(views, 'gone', 'Board')).toBeNull();
        expect(withRenamedView(views, 'a', 'Board', null)).not.toBeNull();
    });

    test('a later chat of a design view takes its name and source in the design', () => {
        const design: ProjectView = {
            kind: 'design',
            id: 'd1',
            name: 'Desktop',
            node: {},
            path: 'desktop',
            chats: [{ id: 'd1-2', name: 'Claude Code 2', node: {} }]
        };

        const named = withRenamedView([design], 'd1-2', 'Darker sidebar', 'auto')!;
        expect(named[0]).toMatchObject({ name: 'Desktop', chats: [{ id: 'd1-2', name: 'Darker sidebar', titleSource: 'auto' }] });
        expect(withRenamedView(named, 'd1-2', 'Darker sidebar', 'auto')).toBeNull();

        const typed = withRenamedView(named, 'd1-2', 'Sidebar', 'user')!;
        expect(typed[0]).toMatchObject({ chats: [{ id: 'd1-2', name: 'Sidebar', titleSource: 'user' }] });
    });

    test('a divider carries a bare label and no source, since nothing it hosts could rename it', () => {
        const views = withRenamedView([{ kind: 'separator', id: 'sep' }], 'sep', 'Scratch')!;
        expect(views[0]).toEqual({ kind: 'separator', id: 'sep', name: 'Scratch' });
        const headings = withRenamedView([{ kind: 'subheader', id: 'h1', name: 'Agents' }], 'h1', 'Scratch')!;
        expect(headings[0]).toEqual({ kind: 'subheader', id: 'h1', name: 'Scratch' });
    });
});

describe('the mark a view wears', () => {
    test('a picked icon is kept until it is handed back', () => {
        const picked = withViewIcon([canvas('a')], 'a', { kind: 'lucide', value: 'rocket' })!;
        expect(picked[0]).toMatchObject({ icon: { kind: 'lucide', value: 'rocket' } });
        expect((withViewIcon(picked, 'a', null)![0] as ProjectCanvasView).icon).toBeUndefined();
        // Handing back an icon a view never had is no change at all.
        expect(withViewIcon([canvas('a')], 'a', null)).toBeNull();
    });

    test('a divider has no room for one', () => {
        expect(withViewIcon([{ kind: 'separator', id: 'sep' }], 'sep', { kind: 'lucide', value: 'rocket' })).toBeNull();
        expect(withViewIcon([{ kind: 'subheader', id: 'h1', name: 'Agents' }], 'h1', { kind: 'lucide', value: 'rocket' })).toBeNull();
    });
});

const IMAGE = { light: { digest: 'a'.repeat(64), ext: 'png' as const } };

describe('an image as the mark of a view', () => {
    test('it sits beside the picked symbol, and taking it away leaves the symbol', () => {
        const picked = withViewIcon([canvas('a')], 'a', { kind: 'lucide', value: 'star' })!;
        const imaged = withViewImage(picked, 'a', IMAGE)!;
        expect(imaged[0]).toMatchObject({ icon: { kind: 'lucide', value: 'star' }, iconImage: IMAGE });
        const cleared = withViewImage(imaged, 'a', null)!;
        expect(cleared[0]).toMatchObject({ icon: { kind: 'lucide', value: 'star' } });
        expect((cleared[0] as ProjectCanvasView).iconImage).toBeUndefined();
    });

    test('picking or clearing a symbol takes the image away too', () => {
        const imaged = withViewImage([canvas('a')], 'a', IMAGE)!;
        expect((withViewIcon(imaged, 'a', { kind: 'lucide', value: 'rocket' })![0] as ProjectCanvasView).iconImage).toBeUndefined();
        // Clearing a symbol the view never had still is a change while it wears an image.
        expect((withViewIcon(imaged, 'a', null)![0] as ProjectCanvasView).iconImage).toBeUndefined();
    });

    test('the same image again, a divider and an unknown kind are no change', () => {
        expect(withViewImage(withViewImage([canvas('a')], 'a', IMAGE)!, 'a', { light: { ...IMAGE.light } })).toBeNull();
        expect(withViewImage([canvas('a')], 'a', null)).toBeNull();
        expect(withViewImage([{ kind: 'separator', id: 'sep' }], 'sep', IMAGE)).toBeNull();
    });

    test('a stored image survives a parse and is written last', () => {
        const view = ProjectViewSchema.parse({ ...canvas('a'), icon: { kind: 'lucide', value: 'star' }, iconImage: IMAGE }) as ProjectCanvasView;
        expect(view.iconImage).toEqual(IMAGE);
        expect(Object.keys(view).at(-1)).toBe('iconImage');
    });
});

describe('moving in the list', () => {
    test('the index is where the view ends up, clamped to the list', () => {
        const views = [canvas('a'), canvas('b'), canvas('c')];
        expect(withMovedView(views, 'c', 0)!.map((view) => view.id)).toEqual(['c', 'a', 'b']);
        expect(withMovedView(views, 'a', 99)!.map((view) => view.id)).toEqual(['b', 'c', 'a']);
        // Where it already stands, and a view the project does not have, are both no change at all.
        expect(withMovedView(views, 'a', 0)).toBeNull();
        expect(withMovedView(views, 'gone', 0)).toBeNull();
    });
});

describe('duplicating', () => {
    test('a copy lands next to its original with new ids and no session to resume', () => {
        const source: ProjectCanvasView = {
            ...canvas('a', [{ ...node('n1'), resume: 'session-1' }]),
            texts: [{ id: 't1', x: 0, y: 0, text: 'hi', size: 16 }],
            edges: [{ id: 'e1', from: 'n1', to: 't1' }]
        };
        const result = withDuplicatedView([source, canvas('b')], 'a', ids())!;
        expect(result.views.map((view) => view.id)).toEqual(['a', result.id, 'b']);
        const copy = result.views[1] as ProjectCanvasView;
        expect(copy.name).toBe('a copy');
        expect(copy.nodes[0]!.id).not.toBe('n1');
        expect(copy.nodes[0]!.resume).toBeUndefined();
        expect(copy.edges[0]).toMatchObject({ from: copy.nodes[0]!.id, to: copy.texts[0]!.id });
    });

    test('a copy of a canvas leaves its designs out, with their lines, group places and layout places', () => {
        const board = { ...node('board', 'design'), path: 'pricing', resume: 'session-1', chats: [{ id: 'board-2', name: 'Dense', node: {} }] };
        const group = { ...node('g1', 'group'), memberIds: ['n1', 'board'] };
        const frame = { x: 0, y: 0, w: 100, h: 100 };
        const source: ProjectCanvasView = {
            ...canvas('a', [node('n1'), board, group]),
            edges: [
                { id: 'e1', from: 'n1', to: 'board' },
                { id: 'e2', from: 'n1', to: 'g1' }
            ],
            layouts: [{ name: 'Wide', nodes: { n1: frame, board: frame }, texts: {} }]
        };
        const result = withDuplicatedView([source], 'a', ids())!;
        const copy = result.views[1] as ProjectCanvasView;

        expect(copy.nodes.map((item) => item.kind)).toEqual(['terminal', 'group']);
        const [terminal, copiedGroup] = copy.nodes;
        expect(copiedGroup!.memberIds).toEqual([terminal!.id]);
        expect(copy.edges).toEqual([{ id: expect.any(String), from: terminal!.id, to: copiedGroup!.id }]);
        expect(Object.keys(copy.layouts[0]!.nodes)).toEqual([terminal!.id]);
        expect(duplicateIdIn(result.views)).toBeNull();
    });

    test('a copy of a canvas keeps its lines under ids of their own', () => {
        const line = { id: 'l1', x: 0, y: 0, endX: 100, endY: 40, stroke: 'ink', strokeWidth: 2, strokeStyle: 'dashed', arrowEnd: true } as const;
        const copy = withDuplicatedView([{ ...canvas('a'), lines: [line] }], 'a', ids())!.views[1] as ProjectCanvasView;
        expect(copy.lines).toHaveLength(1);
        expect(copy.lines![0]).toEqual({ ...line, id: expect.not.stringMatching(/^l1$/) });
    });

    test('a copied group holds the copy of a free line it spelled out', () => {
        const line = { id: 'l1', x: 0, y: 0, endX: 100, endY: 40, stroke: 'ink', strokeWidth: 2, strokeStyle: 'solid', arrowEnd: true } as const;
        const group = { ...node('g1', 'group'), collapsed: true, memberIds: ['l1', 'n1'] };
        const copy = withDuplicatedView([{ ...canvas('a', [node('n1'), group]), lines: [line] }], 'a', ids())!.views[1] as ProjectCanvasView;

        expect(copy.nodes[1]!.memberIds).toEqual([copy.lines![0]!.id, copy.nodes[0]!.id]);
    });

    test('a copied group that only listed a design stays empty, and one read off its frame still is', () => {
        const board = { ...node('board', 'design'), path: 'pricing' };
        const listed = { ...node('g1', 'group'), memberIds: ['board'] };
        const unlisted = { ...node('g2', 'group'), memberIds: [] };
        const copy = withDuplicatedView([canvas('a', [node('n1'), board, listed, unlisted])], 'a', ids())!.views[1] as ProjectCanvasView;

        expect(copy.nodes[1]).toMatchObject({ memberIds: [], membersListed: true });
        expect(copy.nodes[2]!.membersListed).toBeUndefined();
    });

    test('a copy carries the fields this version does not know', () => {
        const source = {
            ...canvas('a', [{ ...node('n1'), resume: 'session-1', location: { line: 3 } } as ProjectCanvasView['nodes'][number]]),
            futureView: { nested: true }
        } as ProjectCanvasView;
        const copy = withDuplicatedView([source], 'a', ids())!.views[1] as ProjectCanvasView;
        expect(copy).toMatchObject({ futureView: { nested: true } });
        expect(copy.nodes[0]).toMatchObject({ location: { line: 3 } });
        expect(copy.nodes[0]!.resume).toBeUndefined();

        const drawing = { kind: 'drawing', id: 'd', name: 'Sketch', futureView: 1, icon: undefined } as ProjectView;
        expect(withDuplicatedView([drawing], 'd', ids())!.views[1]).toMatchObject({ kind: 'drawing', futureView: 1 });
    });

    test('only a canvas, a drawing and a diagram are copied; a view of its own holds a session nobody can clone', () => {
        const views: ProjectView[] = [
            { kind: 'drawing', id: 'd', name: 'Sketch' },
            { kind: 'diagram', id: 'g', name: 'Graph' },
            { kind: 'terminal', id: 'term', name: 'Shell', node: {} }
        ];
        expect(withDuplicatedView(views, 'd', ids())!.views[1]).toMatchObject({ kind: 'drawing', name: 'Sketch copy' });
        expect(withDuplicatedView(views, 'g', ids())!.views[2]).toMatchObject({ kind: 'diagram', name: 'Graph copy' });
        expect(withDuplicatedView(views, 'term', ids())).toBeNull();
    });
});

describe('deleting', () => {
    test('the list loses the view and names the one that left', () => {
        const result = withoutView([canvas('a'), canvas('b')], 'a')!;
        expect(result.views.map((view) => view.id)).toEqual(['b']);
        expect(result.removed.id).toBe('a');
        expect(withoutView([canvas('a')], 'gone')).toBeNull();
    });

    test('taking the last openable view preserves the sidebar dividers', () => {
        const result = withoutView([canvas('a'), { kind: 'separator', id: 'sep' }, { kind: 'subheader', id: 'h1', name: 'Agents' }], 'a')!;
        expect(result.views.map((view) => view.kind)).toEqual(['separator', 'subheader']);
    });
});

describe('a node and a view of its own', () => {
    test('a promoted node keeps its id, carries what it was made with and loses its lines', () => {
        const source: ProjectCanvasView = {
            ...canvas('a', [{ ...node('n1'), cwd: '/repo', command: 'bun dev' }, node('n2')]),
            texts: [{ id: 't1', x: 0, y: 0, text: 'hi', size: 16 }],
            edges: [{ id: 'e1', from: 'n1', to: 't1' }]
        };
        const result = withNodeAsView([source, canvas('b')], 'n1')!;
        expect(result.views.map((view) => view.id)).toEqual(['a', 'n1', 'b']);
        expect(result.view).toMatchObject({ kind: 'terminal', name: 'n1', node: { cwd: '/repo', command: 'bun dev' } });
        const left = result.views[0] as ProjectCanvasView;
        expect(left.nodes.map((each) => each.id)).toEqual(['n2']);
        expect(left.edges).toEqual([]);
        expect(left.texts).toHaveLength(1);
    });

    test('a name keeps its source both ways, so a session renames neither over a name a person typed', () => {
        const nodes: ProjectCanvasView['nodes'] = [
            { ...node('chat', 'chat'), titleSource: 'user' },
            { ...node('page', 'browser'), url: 'https://example.com', titleSource: 'user' },
            { ...node('phone', 'device'), device: { platform: 'ios', kind: 'simulator', name: 'iPhone 18 Pro', runtime: 'iOS 27.0' }, titleSource: 'user' },
            { ...node('board', 'design'), path: 'pricing', titleSource: 'auto' },
            { ...node('out', 'artifact'), artifact: { id: 'art-1', version: 'ver-3' }, titleSource: 'user' }
        ];

        for (const each of nodes) {
            const promoted = withNodeAsView([canvas('a', nodes)], each.id)!;

            expect(promoted.view).toMatchObject({ name: each.title, titleSource: each.titleSource });
            expect(withViewAsNode(promoted.views, each.id, 'a', { x: 0, y: 0 })!.node.titleSource).toBe(each.titleSource);
        }
    });

    test('a promoted node leaves the group that listed it, so put back it stands on its own', () => {
        const group = { ...node('g1', 'group'), collapsed: true, memberIds: ['n1', 'n2'] };
        const promoted = withNodeAsView([canvas('a', [node('n1'), node('n2'), group])], 'n1')!;
        const back = withViewAsNode(promoted.views, 'n1', 'a', { x: 9000, y: 0 })!;

        expect((back.views[0] as ProjectCanvasView).nodes.find((each) => each.id === 'g1')!.memberIds).toEqual(['n2']);
    });

    test('a design node becomes a design view and back with its folder and every chat, under the same ids', () => {
        const chats = [{ id: 'board-2', name: 'Dense', node: { provider: 'codex' as const, resume: 'thread-2' } }];
        const board = { ...node('board', 'design'), title: 'Pricing', provider: 'claude' as const, resume: 'session-1', path: 'pricing', chats };
        const promoted = withNodeAsView([canvas('a', [board])], 'board')!;
        expect(promoted.view).toEqual({
            kind: 'design',
            id: 'board',
            name: 'Pricing',
            node: { provider: 'claude', resume: 'session-1' },
            path: 'pricing',
            chats
        });
        expect(idsInViews(promoted.views)).toContain('board-2');

        const stored = ProjectDocumentSchema.shape.views.parse(promoted.views);
        const back = withViewAsNode(stored, 'board', 'a', { x: 0, y: 0 })!;
        expect(back.node).toMatchObject({ id: 'board', kind: 'design', title: 'Pricing', path: 'pricing', provider: 'claude', resume: 'session-1', chats });
        expect(sessionNodesOfView(back.views[0]!)).toEqual([
            { id: 'board', kind: 'chat' },
            { id: 'board-2', kind: 'chat' }
        ]);
        expect(idsInViews(back.views)).toContain('board-2');
    });

    test('a design node without a folder of its own stays on its canvas', () => {
        expect(withNodeAsView([canvas('a', [node('board', 'design')])], 'board')).toBeNull();
        expect(withNodeAsView([canvas('a', [{ ...node('board', 'design'), path: '..' }])], 'board')).toBeNull();
    });

    test('a later chat of a design this version cannot read goes along as it is, both ways', () => {
        const chats = [{ id: 'board-2', name: 'Dense', node: {} }, { id: 'board-3' }];
        const board = { ...node('board', 'design'), path: 'pricing', chats };
        const promoted = withNodeAsView([canvas('a', [board])], 'board')!;
        expect(promoted.view).toMatchObject({ kind: 'design', chats });
        expect(sessionNodesOfView(promoted.view)).toEqual([
            { id: 'board', kind: 'chat' },
            { id: 'board-2', kind: 'chat' }
        ]);

        const back = withViewAsNode(ProjectDocumentSchema.shape.views.parse(promoted.views), 'board', 'a', { x: 0, y: 0 })!;
        expect(back.node.chats).toEqual(chats);
    });

    test('only a session leaves the canvas', () => {
        expect(withNodeAsView([canvas('a', [node('g1', 'group')])], 'g1')).toBeNull();
        expect(withNodeAsView([canvas('a')], 'nobody')).toBeNull();
    });

    test('an artifact node becomes a view and back with what it shows', () => {
        const reference = { id: 'art-1', version: 'ver-3' };
        const promoted = withNodeAsView([canvas('a', [{ ...node('out', 'artifact'), artifact: reference }])], 'out')!;
        expect(promoted.view).toEqual({ kind: 'artifact', id: 'out', name: 'out', node: { artifact: reference } });
        // Through the schema, as the next load reads it.
        const stored = ProjectDocumentSchema.shape.views.parse(promoted.views);
        const back = withViewAsNode(stored, 'out', 'a', { x: 0, y: 0 })!;
        expect(back.node).toMatchObject({ id: 'out', kind: 'artifact', title: 'out', artifact: reference });
    });

    test('a view put back on a canvas is the same node under the same id', () => {
        const views: ProjectView[] = [canvas('a'), { kind: 'terminal', id: 'term', name: 'Shell', node: { cwd: '/repo' } }];
        const result = withViewAsNode(views, 'term', 'a', { x: 20, y: 30 })!;
        expect(result.views.map((view) => view.id)).toEqual(['a']);
        expect(result.node).toMatchObject({ id: 'term', kind: 'terminal', title: 'Shell', cwd: '/repo', x: 20, y: 30, w: 560, h: 360 });
        expect((result.views[0] as ProjectCanvasView).nodes.map((each) => each.id)).toEqual(['term']);
    });

    test('a simulator moves between canvas and view without storing its local device id', () => {
        const device = { platform: 'ios' as const, kind: 'simulator' as const, name: 'iPhone 18 Pro', runtime: 'iOS 27.0' };
        const source = canvas('a', [{ ...node('phone', 'device'), device }]);
        const promoted = withNodeAsView([source], 'phone')!;

        expect(promoted.view).toEqual({ kind: 'device', id: 'phone', name: 'phone', device });
        expect(JSON.stringify(promoted.view)).not.toContain('deviceId');

        const restored = withViewAsNode(promoted.views, 'phone', 'a', { x: 20, y: 30 })!;
        expect(restored.node).toMatchObject({ id: 'phone', kind: 'device', device, x: 20, y: 30, w: 360, h: 720 });
    });

    test('a chat keeps its account and the fields this version does not know through a view of its own and back', () => {
        const chat = { ...node('c1', 'chat'), provider: 'claude', account: 'work', futureFlag: 1 } as ProjectCanvasView['nodes'][number];
        const promoted = withNodeAsView([canvas('a', [chat]), canvas('b')], 'c1')!;
        expect(promoted.view).toMatchObject({ kind: 'chat', node: { provider: 'claude', account: 'work', futureFlag: 1 } });

        const restored = withViewAsNode(promoted.views, 'c1', 'b', { x: 0, y: 0 })!;
        expect(restored.node).toMatchObject({ id: 'c1', kind: 'chat', provider: 'claude', account: 'work', futureFlag: 1 });
    });

    test('a browser keeps an unknown field through a view of its own and back', () => {
        const browser = { ...node('page', 'browser'), url: 'https://example.com', futureFlag: 'a' } as ProjectCanvasView['nodes'][number];
        const promoted = withNodeAsView([canvas('a', [browser])], 'page')!;
        expect(promoted.view).toMatchObject({ kind: 'browser', url: 'https://example.com', futureFlag: 'a' });

        const restored = withViewAsNode(promoted.views, 'page', 'a', { x: 0, y: 0 })!;
        expect(restored.node).toMatchObject({ id: 'page', kind: 'browser', url: 'https://example.com', futureFlag: 'a' });
    });

    test('a drawing is a file, so it is never put on a canvas as itself', () => {
        const views: ProjectView[] = [canvas('a'), { kind: 'drawing', id: 'd', name: 'Sketch' }];
        expect(withViewAsNode(views, 'd', 'a', { x: 0, y: 0 })).toBeNull();
    });
});

describe('moving items to another canvas', () => {
    type Node = ProjectCanvasView['nodes'][number];
    const placed = (item: Node, x: number, y: number, extra: Partial<Node> = {}): Node => ({ ...item, x, y, ...extra });
    const line = (id: string, x: number, y: number, endX: number, endY: number) =>
        ({ id, x, y, endX, endY, stroke: 'ink', strokeWidth: 2, strokeStyle: 'solid' }) as const;
    const canvasOf = (views: readonly ProjectView[], id: string): ProjectCanvasView => views.find((view) => view.id === id) as ProjectCanvasView;
    const idsOf = (items: readonly { id: string }[]): string[] => items.map((item) => item.id);

    test('nodes, texts and lines keep their ids, their fields and how they stand to each other', () => {
        const source: ProjectCanvasView = {
            ...canvas('a', [
                placed(node('n1'), 0, 0, { resume: 'session-1' } as Partial<Node>),
                placed(node('n2', 'chat'), 200, 40),
                placed(node('stays'), 900, 900)
            ]),
            texts: [{ id: 't1', x: 10, y: 300, text: 'hi', size: 16 }],
            lines: [line('l1', 0, 400, 200, 400)]
        };
        const result = withItemsOnView([source, canvas('b')], 'a', ['n1', 'n2', 't1', 'l1'], { viewId: 'b' })!;
        const target = canvasOf(result.views, 'b');

        expect(result.offset).toEqual({ x: 0, y: 0 });
        expect(target.nodes).toEqual([source.nodes[0], source.nodes[1]]);
        expect(target.texts).toEqual(source.texts);
        expect(target.lines).toEqual(source.lines);
        expect(idsOf(canvasOf(result.views, 'a').nodes)).toEqual(['stays']);
        expect(canvasOf(result.views, 'a').texts).toEqual([]);
        expect(canvasOf(result.views, 'a').lines).toEqual([]);
        expect(result).toMatchObject({ sourceViewId: 'a', targetViewId: 'b', created: false, nodeIds: ['n1', 'n2'], textIds: ['t1'], lineIds: ['l1'] });
        expect(duplicateIdIn(result.views)).toBeNull();
    });

    test('an edge inside the set goes along whole, one across the border is dropped and reported by its kind', () => {
        const source: ProjectCanvasView = {
            ...canvas('a', [node('n1'), node('n2'), node('n3')]),
            edges: [
                {
                    id: 'inside',
                    from: 'n1',
                    to: 'n2',
                    role: 'target',
                    fromSide: 'right',
                    toSide: 'left',
                    label: 'drives',
                    futureEnd: 'kept'
                } as ProjectCanvasView['edges'][number],
                { id: 'context', from: 'n2', to: 'n3' },
                { id: 'origin', from: 'n3', to: 'n1', role: 'origin' },
                { id: 'newer', from: 'n1', to: 'n3', role: 'hologram' },
                { id: 'behind', from: 'n3', to: 'n3' }
            ]
        };
        const result = withItemsOnView([source, canvas('b')], 'a', ['n1', 'n2'], { viewId: 'b' })!;

        expect(canvasOf(result.views, 'b').edges).toEqual([source.edges[0]!]);
        expect(idsOf(canvasOf(result.views, 'a').edges)).toEqual(['behind']);
        expect(result.edgeIds).toEqual(['inside']);
        expect(idsOf(result.droppedEdges)).toEqual(['context', 'origin', 'newer']);
        expect(edgeKindCounts(result.droppedEdges)).toEqual({ context: 1, target: 0, origin: 1, other: 1 });
    });

    test('a later chat of a design counts as its design, for what is named and for the ends of an edge', () => {
        const board = { ...node('board', 'design'), path: 'pricing', chats: [{ id: 'board-2', name: 'Dense', node: {} }] } as Node;
        const source: ProjectCanvasView = {
            ...canvas('a', [board, node('n1'), node('n2')]),
            edges: [
                { id: 'along', from: 'board-2', to: 'n1' },
                { id: 'dropped', from: 'n2', to: 'board-2' }
            ]
        };
        const result = withItemsOnView([source, canvas('b')], 'a', ['board-2', 'n1'], { viewId: 'b' })!;

        expect(canvasOf(result.views, 'b').nodes).toEqual([board, source.nodes[1]]);
        expect(idsOf(canvasOf(result.views, 'b').edges)).toEqual(['along']);
        expect(idsOf(result.droppedEdges)).toEqual(['dropped']);
        expect(duplicateIdIn(result.views)).toBeNull();
    });

    test('a group takes all it holds, nested, collapsed and read off positions alike, and spells out its members on the target', () => {
        const inner = placed(node('inner', 'group'), 100, 100, { w: 400, h: 300 });
        const folded = placed(node('folded', 'group'), 2000, 0, { w: 400, h: 40, collapsed: true, expandedHeight: 300, memberIds: ['far'] });
        const outer = placed(node('outer', 'group'), 0, 0, { w: 1000, h: 800, memberIds: ['inner', 'folded', 'l1'] });
        const source: ProjectCanvasView = {
            ...canvas('a', [outer, inner, folded, placed(node('deep'), 200, 200), placed(node('far'), 2100, 100), placed(node('away'), 5000, 5000)]),
            texts: [{ id: 'label', x: 300, y: 250, text: 'in inner', size: 16 }],
            lines: [line('l1', 3000, 0, 3100, 0)]
        };
        const result = withItemsOnView([source, canvas('b')], 'a', ['outer'], { viewId: 'b' })!;
        const target = canvasOf(result.views, 'b');

        expect(result.nodeIds).toEqual(['outer', 'inner', 'folded', 'deep', 'far']);
        expect(result.textIds).toEqual(['label']);
        expect(result.lineIds).toEqual(['l1']);
        expect(target.nodes.find((each) => each.id === 'inner')).toMatchObject({ memberIds: ['deep', 'label'] });
        expect(target.nodes.find((each) => each.id === 'outer')).toMatchObject({ memberIds: ['inner', 'folded', 'l1'] });
        expect(target.nodes.find((each) => each.id === 'folded')).toMatchObject({ collapsed: true, memberIds: ['far'] });
        expect(idsOf(canvasOf(result.views, 'a').nodes)).toEqual(['away']);
    });

    test('a group that goes along never catches what already stands on the target', () => {
        const frame = placed(node('frame', 'group'), 0, 0, { w: 600, h: 600 });
        const source = canvas('a', [frame, placed(node('member'), 100, 100)]);
        const there = canvas('b', [placed(node('resident'), 200, 200)]);
        // Laid straight over the resident on purpose: the frame holds only what it brought.
        const result = withItemsOnView([source, there], 'a', ['frame'], { viewId: 'b' }, { x: 0, y: 0 })!;

        expect(canvasOf(result.views, 'b').nodes.find((each) => each.id === 'frame')).toMatchObject({ memberIds: ['member'] });
    });

    test('a member named on its own leaves its group, and the group stays even with nothing left in it', () => {
        const listed = placed(node('listed', 'group'), 0, 0, { w: 400, h: 400, memberIds: ['n1'] });
        const geometric = placed(node('geometric', 'group'), 1000, 0, { w: 400, h: 400 });
        const source = canvas('a', [listed, geometric, placed(node('n1'), 100, 100), placed(node('n2'), 1100, 100), placed(node('n3'), 1200, 200)]);
        const result = withItemsOnView([source, canvas('b')], 'a', ['n1', 'n2'], { viewId: 'b' })!;
        const left = canvasOf(result.views, 'a');

        expect(left.nodes.find((each) => each.id === 'listed')).toMatchObject({ memberIds: [], membersListed: true });
        // A group that reads members off positions is left as it was, and holds only what stayed.
        expect(left.nodes.find((each) => each.id === 'geometric')).toEqual(geometric);
        expect(result.nodeIds).toEqual(['n1', 'n2']);
    });

    test('a group the move does not touch is the same object afterwards', () => {
        const other = placed(node('other', 'group'), 5000, 0, { w: 400, h: 400, memberIds: ['n3'] });
        const source = canvas('a', [other, node('n1'), placed(node('n3'), 5100, 100)]);
        const result = withItemsOnView([source, canvas('b')], 'a', ['n1'], { viewId: 'b' })!;
        expect(canvasOf(result.views, 'a').nodes[0]).toBe(other);
    });

    test('what moves keeps its stacking order and goes on top of the target', () => {
        const source = canvas('a', [node('n3'), node('n1'), node('n2')]);
        const result = withItemsOnView([source, canvas('b', [placed(node('old'), 0, 0)])], 'a', ['n2', 'n3'], { viewId: 'b' })!;
        expect(idsOf(canvasOf(result.views, 'b').nodes)).toEqual(['old', 'n3', 'n2']);
    });

    test('on a canvas with content the set lands to the right of all of it, one translation, frames and both ends of lines included', () => {
        const there: ProjectCanvasView = {
            ...canvas('b', [placed(node('old'), 0, 0), placed(node('frame', 'group'), -400, 200, { w: 1000, h: 40, collapsed: true, expandedHeight: 600 })]),
            lines: [line('far', 0, -96, 1600, 40)]
        };
        const source: ProjectCanvasView = {
            ...canvas('a', [placed(node('n1'), 3000, 3000), placed(node('n2'), 3200, 3100)]),
            lines: [line('l1', 2900, 3050, 3000, 3050)]
        };
        const result = withItemsOnView([source, there], 'a', ['n1', 'n2', 'l1'], { viewId: 'b' })!;
        const target = canvasOf(result.views, 'b');

        // The far end of the line on the target sets its right edge, its other end its top; 1600 + 40 - 2900 is no whole grid step, so it rounds out.
        expect(result.offset).toEqual({ x: -1256, y: -96 - 3000 });
        expect(target.nodes.find((each) => each.id === 'n1')).toMatchObject({ x: 3000 + result.offset.x, y: 3000 + result.offset.y });
        expect(target.nodes.find((each) => each.id === 'n2')).toMatchObject({ x: 3200 + result.offset.x, y: 3100 + result.offset.y });
        expect(target.lines!.find((each) => each.id === 'l1')).toMatchObject({ x: 1644, endX: 1744, y: 3050 + result.offset.y, endY: 3050 + result.offset.y });
        const landed = contentRect({ nodes: target.nodes.filter((each) => result.nodeIds.includes(each.id)), texts: [], lines: [] })!;
        const before = contentRect(there)!;
        expect(landed.x).toBeGreaterThanOrEqual(before.x + before.w + 40);
    });

    test('a collapsed frame counts at the size it opens to, and a step off the grid is rounded out to a whole one', () => {
        const there = canvas('b', [placed(node('frame', 'group'), 0, 0, { w: 333, h: 40, collapsed: true, expandedHeight: 900 })]);
        const moving = { nodes: [placed(node('n1'), 7, 2)], texts: [], lines: [] };
        expect(contentRect(there)).toEqual({ x: 0, y: 0, w: 333, h: 900 });
        expect(offsetBesideContent(there, moving)).toEqual({ x: 368, y: 0 });
        expect(offsetBesideContent(canvas('empty'), moving)).toEqual({ x: 0, y: 0 });
    });

    test('a new canvas is made in the same change, under the source, and the set keeps its places there', () => {
        const source = canvas('a', [placed(node('n1'), 300, 300)]);
        const result = withItemsOnView([source, canvas('z')], 'a', ['n1'], { newCanvas: { id: 'fresh', name: 'Split off' } })!;

        expect(result.views.map((view) => view.id)).toEqual(['a', 'fresh', 'z']);
        expect(result.created).toBe(true);
        expect(result.targetViewId).toBe('fresh');
        expect(canvasOf(result.views, 'fresh')).toEqual({ ...canvas('fresh', [placed(node('n1'), 300, 300)]), name: 'Split off' });
    });

    test('named layouts are left as they are on both canvases', () => {
        const frame = { x: 0, y: 0, w: 100, h: 80 };
        const source: ProjectCanvasView = { ...canvas('a', [node('n1')]), layouts: [{ name: 'Wide', nodes: { n1: frame }, texts: {} }] };
        const result = withItemsOnView([source, canvas('b')], 'a', ['n1'], { viewId: 'b' })!;
        expect(canvasOf(result.views, 'a').layouts).toEqual(source.layouts);
        expect(canvasOf(result.views, 'b').layouts).toEqual([]);
    });

    test('a node mirroring a view keeps the view it names', () => {
        const mirror = { ...node('sketch', 'drawing'), source: 'd1' } as Node;
        const result = withItemsOnView([canvas('a', [mirror]), canvas('b'), { kind: 'drawing', id: 'd1', name: 'Sketch' }], 'a', ['sketch'], { viewId: 'b' })!;
        expect(canvasOf(result.views, 'b').nodes[0]).toEqual(mirror);
    });

    test('nothing moves to the same canvas, to what is no canvas, to a hidden canvas, with an id the source lacks, or onto a taken id', () => {
        const views: ProjectView[] = [
            canvas('a', [node('n1')]),
            canvas('b'),
            { ...canvas('hidden'), hidden: true },
            { kind: 'drawing', id: 'd', name: 'Sketch' }
        ];
        expect(withItemsOnView(views, 'a', ['n1'], { viewId: 'a' })).toBeNull();
        expect(withItemsOnView(views, 'a', ['n1'], { viewId: 'd' })).toBeNull();
        expect(withItemsOnView(views, 'a', ['n1'], { viewId: 'hidden' })).toBeNull();
        expect(withItemsOnView(views, 'a', ['n1'], { viewId: 'gone' })).toBeNull();
        expect(withItemsOnView(views, 'a', ['n1', 'ghost'], { viewId: 'b' })).toBeNull();
        expect(withItemsOnView(views, 'a', [], { viewId: 'b' })).toBeNull();
        expect(withItemsOnView(views, 'd', ['n1'], { viewId: 'b' })).toBeNull();
        expect(withItemsOnView(views, 'hidden', ['n1'], { viewId: 'b' })).toBeNull();
        expect(withItemsOnView(views, 'a', ['n1'], { newCanvas: { id: 'b', name: 'Taken' } })).toBeNull();
        expect(withItemsOnView(views, 'a', ['n1'], { newCanvas: { id: 'n1', name: 'Taken' } })).toBeNull();
    });

    test('both canvases read back the same after the file is written and read again', () => {
        const group = placed(node('g', 'group'), 0, 0, { w: 600, h: 600 });
        const source: ProjectCanvasView = {
            ...canvas('a', [group, placed(node('n1'), 100, 100), placed(node('n2', 'chat'), 300, 300), placed(node('stays'), 2000, 0)]),
            texts: [{ id: 't1', x: 200, y: 450, text: 'hi', size: 16 }],
            edges: [
                { id: 'e1', from: 'n1', to: 'n2' },
                { id: 'e2', from: 'n2', to: 'stays' }
            ],
            lines: [line('l1', 100, 500, 300, 500)]
        };
        const result = withItemsOnView([source, canvas('b', [placed(node('old'), 0, 0)])], 'a', ['g'], { viewId: 'b' })!;
        const reread = ProjectDocumentSchema.shape.views.parse(JSON.parse(JSON.stringify(result.views)));

        expect(reread).toEqual(result.views);
        expect(duplicateIdIn(reread)).toBeNull();
    });

    test('a move within one file changes only the lines it cuts', () => {
        const source: ProjectCanvasView = {
            ...canvas('a', [node('n1'), node('n2')]),
            edges: [
                { id: 'context', from: 'n1', to: 'n2' },
                { id: 'target', from: 'n2', to: 'n1', role: 'target' }
            ]
        };
        const move = withItemsOnView([source, canvas('b')], 'a', ['n1'], { viewId: 'b' })!;

        for (const side of [true, false]) {
            expect(itemsMoveEffects(move, { source: side, target: side })).toEqual({
                cutLines: { context: 1, target: 1, origin: 0, other: 0 },
                sharing: null,
                designFolders: []
            });
        }
        expect(move.droppedEdges.map(edgeKindOf)).toEqual(['context', 'target']);
    });

    test('a move between the files names the file it goes into and the design folders that change sides', () => {
        const design = (id: string, path: string): Node => ({ ...node(id, 'design'), title: id, path }) as Node;
        const source = canvas('a', [design('named', 'pricing'), design('placed', 'docs/site'), design('stays', 'other'), node('n1')]);
        const move = withItemsOnView([source, canvas('b')], 'a', ['named', 'placed', 'n1'], { viewId: 'b' })!;

        expect(itemsMoveEffects(move, { source: false, target: true })).toMatchObject({
            sharing: 'shared',
            // A design that named a folder of the project keeps it on either side.
            designFolders: [{ design: 'named', from: '.ruimte/private/designs/pricing', to: '.ruimte/designs/pricing' }]
        });
        expect(itemsMoveEffects(move, { source: true, target: false })).toMatchObject({
            sharing: 'private',
            designFolders: [{ design: 'named', from: '.ruimte/designs/pricing', to: '.ruimte/private/designs/pricing' }]
        });
    });

    test('hundreds of nodes in nested groups with many edges move in one pass', () => {
        const nodes: Node[] = [];
        const edges: ProjectCanvasView['edges'] = [];
        for (let group = 0; group < 40; group++) {
            const members = Array.from({ length: 12 }, (_, i) => `n${group}-${i}`);
            const inner = `inner${group}`;
            nodes.push(placed(node(`g${group}`, 'group'), group * 2000, 0, { w: 1800, h: 1800, memberIds: [inner, ...members.slice(6)] }));
            nodes.push(placed(node(inner, 'group'), group * 2000 + 40, 40, { w: 900, h: 900, memberIds: members.slice(0, 6) }));
            members.forEach((id, i) => nodes.push(placed(node(id), group * 2000 + 100 + i * 120, 100)));
            members.forEach((id, i) => edges.push({ id: `e-${id}`, from: id, to: `n${(group + 1) % 40}-${i}` }));
        }
        const source: ProjectCanvasView = { ...canvas('a', nodes), edges };
        const named = Array.from({ length: 20 }, (_, group) => `g${group}`);
        const result = withItemsOnView([source, canvas('b', [placed(node('old'), 0, 0)])], 'a', named, { viewId: 'b' })!;

        expect(result.nodeIds).toHaveLength(20 * 14);
        expect(result.droppedEdges).toHaveLength(24);
        expect(canvasOf(result.views, 'a').nodes).toHaveLength(20 * 14);
        expect(duplicateIdIn(result.views)).toBeNull();
    });
});

describe('what a view keeps running', () => {
    test('a canvas answers for its shells and its agents, and for nothing that only draws', () => {
        const view = canvas('a', [node('n1'), node('n2', 'chat'), node('n3', 'browser'), node('n4', 'note')]);
        expect(sessionNodesOfView(view)).toEqual([
            { id: 'n1', kind: 'terminal' },
            { id: 'n2', kind: 'chat' }
        ]);
    });

    test('a view of its own is the one daemon session it is; browsers, devices and files are none', () => {
        expect(sessionNodesOfView({ kind: 'chat', id: 'c1', name: 'Planner', node: {} })).toEqual([{ id: 'c1', kind: 'chat' }]);
        expect(sessionNodesOfView({ kind: 'design', id: 'd1', name: 'Onboarding', node: {}, path: 'designs/onboarding' })).toEqual([
            { id: 'd1', kind: 'chat' }
        ]);
        expect(sessionNodesOfView({ kind: 'browser', id: 'p1', name: 'Page', url: 'https://bas.dev' })).toEqual([]);
        expect(sessionNodesOfView({ kind: 'separator', id: 'sep' })).toEqual([]);
    });
});
