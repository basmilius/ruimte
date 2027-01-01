import { describe, expect, test } from 'bun:test';
import type { Referable } from '@adecore/agents-react/chat';
import { isCanvasView, type ProjectNode, type ProjectText, type ProjectView } from '@ruimte/contracts';
import { ProjectReferables, withReachedProjects } from '@/chat/referables';
import fixture from '../../../ios/Tests/Fixtures/view-references.json';

function node(id: string, kind: ProjectNode['kind'], title: string, extra: Partial<ProjectNode> = {}): ProjectNode {
    return { id, kind, title, x: 0, y: 0, w: 100, h: 100, ...extra } as ProjectNode;
}

const BOARD = {
    kind: 'canvas',
    id: 'board',
    name: 'Board',
    nodes: [
        node('chat-here', 'chat', 'Lead'),
        node('note-1', 'note', 'Research'),
        node('sketch-node', 'drawing', 'Sketch', { viewId: 'sketch' }),
        node('group-1', 'group', 'Group'),
        node('remote', 'terminal', 'Elsewhere', { machine: 'machine-b' })
    ],
    texts: [{ id: 'text-1', text: 'Goals\nmore', x: 0, y: 0 }],
    edges: []
} as unknown as ProjectView;

const VIEWS = [
    BOARD,
    { kind: 'separator', id: 'sep' },
    { kind: 'subheader', id: 'sub', name: 'Later' },
    { kind: 'drawing', id: 'sketch', name: 'Sketch' },
    { kind: 'chat', id: 'chat-view', name: 'Research', node: {} },
    { kind: 'chat', id: 'chat-hidden', name: 'Inline edit', node: {}, hidden: true },
    { kind: 'note', id: 'other-note', name: 'Research' }
] as unknown as ProjectView[];

function nodesOf(view: ProjectView): readonly ProjectNode[] {
    return isCanvasView(view) ? view.nodes : [];
}

function textsOf(view: ProjectView): readonly ProjectText[] {
    return isCanvasView(view) ? view.texts : [];
}

function projectReferables(views: readonly ProjectView[], nodes: typeof nodesOf, texts: typeof textsOf, chatId: string): readonly Referable[] {
    return new ProjectReferables(views, nodes, texts).of(chatId);
}

describe('ProjectReferables', () => {
    test('a chat on a canvas gets what stands there first, a drawing node standing for its view', () => {
        expect(projectReferables(VIEWS, nodesOf, textsOf, 'chat-here')).toEqual([
            { id: 'note-1', name: 'Research', kind: 'note', group: 'canvas' },
            { id: 'sketch', name: 'Sketch', kind: 'drawing', group: 'canvas' },
            { id: 'text-1', name: 'Goals', kind: 'text', group: 'canvas' },
            { id: 'board', name: 'Board', kind: 'canvas', group: 'views' },
            { id: 'chat-view', name: 'Research', kind: 'chat', group: 'views' }
        ]);
    });

    test('a chat view gets the views and what stands on each canvas, without itself, dividers or hidden chats', () => {
        expect(projectReferables(VIEWS, nodesOf, textsOf, 'chat-view').map((item) => item.id)).toEqual(['board', 'chat-here', 'note-1', 'sketch']);
    });

    test('a node with the name and kind of a view is told apart by its canvas', () => {
        const board = { ...BOARD, nodes: [...(BOARD as { nodes: ProjectNode[] }).nodes, node('chat-twin', 'chat', 'Research')] } as ProjectView;
        const items = projectReferables([board, ...VIEWS.slice(1)], nodesOf, textsOf, 'chat-here');
        expect(items.find((item) => item.id === 'chat-twin')?.detail).toBe('Board');
        expect(items.find((item) => item.id === 'chat-view')?.detail).toBeUndefined();
        expect(items.find((item) => item.id === 'note-1')?.detail).toBeUndefined();
    });

    test('disambiguates case-insensitive twins of the same kind, including two items on the same canvas', () => {
        const board = {
            ...BOARD,
            nodes: [...(BOARD as { nodes: ProjectNode[] }).nodes, node('chat-lower', 'chat', 'research'), node('note-lower', 'note', 'research')]
        } as ProjectView;
        const items = projectReferables([board, ...VIEWS.slice(1)], nodesOf, textsOf, 'chat-here');

        expect(items.find((item) => item.id === 'chat-lower')?.detail).toBe('Board');
        expect(items.find((item) => item.id === 'chat-view')?.detail).toBeUndefined();
        expect(items.find((item) => item.id === 'note-1')?.detail).toBe('Board');
        expect(items.find((item) => item.id === 'note-lower')?.detail).toBe('Board');
    });

    test('a design node is offered as a design, and a later chat of it gets the canvas its design stands on', () => {
        const design = node('design-1', 'design', 'Landing', { chats: [{ id: 'design-later', name: 'Second pass', node: {} }] });
        const board = { ...BOARD, nodes: [...(BOARD as { nodes: ProjectNode[] }).nodes, design] } as ProjectView;
        const items = projectReferables([board, ...VIEWS.slice(1)], nodesOf, textsOf, 'design-later');
        expect(items.find((item) => item.id === 'design-1')).toEqual({ id: 'design-1', name: 'Landing', kind: 'design', group: 'canvas' });
        expect(items.find((item) => item.id === 'note-1')?.group).toBe('canvas');
    });
});

describe('the chats of a design', () => {
    const later = [
        { id: 'later', name: 'Second pass', node: {} },
        { id: 'latest', name: 'Third pass', node: {} }
    ];
    const desktop = { kind: 'design', id: 'desktop', name: 'Desktop', path: 'designs/desktop', node: {}, chats: later } as unknown as ProjectView;
    const board = {
        ...BOARD,
        nodes: [node('chat-here', 'chat', 'Lead'), node('site', 'design', 'Site', { chats: later }), node('note-1', 'note', 'Research')]
    } as ProjectView;
    const lead = { kind: 'chat', id: 'lead', name: 'Lead', node: {} } as unknown as ProjectView;

    const rows = (views: ProjectView[], chatId: string) =>
        projectReferables(views, nodesOf, () => [], chatId).map((item) => [item.id, item.group, (item.trail ?? []).map((step) => step.id).join('/')]);

    test('come right after their design view, under it', () => {
        expect(rows([desktop, lead], 'lead')).toEqual([
            ['desktop', 'views', ''],
            ['later', 'views', 'desktop'],
            ['latest', 'views', 'desktop']
        ]);
    });

    test('leave out the one that asks, and the design with it when that is its first chat', () => {
        expect(rows([desktop, lead], 'later').map(([id]) => id)).toEqual(['desktop', 'latest', 'lead']);
        expect(rows([desktop, lead], 'desktop').map(([id]) => id)).toEqual(['later', 'latest', 'lead']);
    });

    test('of a design node come under that node, on the canvas of the chat that asks and from a chat view alike', () => {
        expect(rows([board, lead], 'chat-here').slice(0, 4)).toEqual([
            ['site', 'canvas', ''],
            ['later', 'canvas', 'site'],
            ['latest', 'canvas', 'site'],
            ['note-1', 'canvas', '']
        ]);
        expect(rows([board, lead], 'lead')).toEqual([
            ['board', 'views', ''],
            ['chat-here', 'views', 'board'],
            ['site', 'views', 'board'],
            ['later', 'views', 'board/site'],
            ['latest', 'views', 'board/site'],
            ['note-1', 'views', 'board']
        ]);
        expect(rows([board, lead], 'later').map(([id]) => id)).toEqual(['chat-here', 'site', 'latest', 'note-1', 'board', 'lead']);
    });
});

describe('the offer the iPhone shares', () => {
    test('is the same list, groups, order and names the iPhone offers for the fixture project', () => {
        const views = fixture.views as unknown as ProjectView[];
        expect(projectReferables(views, nodesOf, textsOf, fixture.chatId)).toEqual(fixture.referables as Referable[]);
    });
});

describe('references across canvases and projects', () => {
    const canvas = { kind: 'canvas', id: 'board', name: 'Board', nodes: [node('runner', 'terminal', 'Runner')], texts: [] } as unknown as ProjectView;

    test('a chat view reaches a node through the canvas it stands on', () => {
        const chatView = { kind: 'chat', id: 'lead', name: 'Lead' } as unknown as ProjectView;
        const items = projectReferables([chatView, canvas], nodesOf, textsOf, 'lead');

        expect(items.map((item) => item.id)).toEqual(['board', 'runner']);
        expect(items[1]?.trail).toEqual([{ id: 'board', name: 'Board', kind: 'canvas' }]);
    });

    test('a chat on a canvas reaches a node of another canvas through that canvas, once a person searches', () => {
        const other = { ...canvas, id: 'later', name: 'Later' } as ProjectView;
        const hidden = { ...canvas, id: 'far', name: 'Far', hidden: true, nodes: [node('far-shell', 'terminal', 'Shell')] } as ProjectView;

        expect(projectReferables([BOARD, other, hidden], nodesOf, textsOf, 'chat-here').slice(-3)).toEqual([
            { id: 'board', name: 'Board', kind: 'canvas', group: 'views' },
            { id: 'later', name: 'Later', kind: 'canvas', group: 'views' },
            { id: 'runner', name: 'Runner', kind: 'terminal', group: 'views', trail: [{ id: 'later', name: 'Later', kind: 'canvas' }], searchOnly: true }
        ] as Referable[]);
    });

    test('a twin on another canvas leaves the row on the own canvas as it was', () => {
        const other = { ...canvas, id: 'later', name: 'Later', nodes: [node('note-2', 'note', 'Research')] } as ProjectView;
        const items = projectReferables([BOARD, other], nodesOf, textsOf, 'chat-here');

        expect(items.find((item) => item.id === 'note-1')).toEqual({ id: 'note-1', name: 'Research', kind: 'note', group: 'canvas' });
        expect(items.find((item) => item.id === 'note-2')?.trail).toEqual([{ id: 'later', name: 'Later', kind: 'canvas' }]);
    });

    test("another project comes under its own heading, behind the chat's project", () => {
        const own = [{ id: 'board', name: 'Board', kind: 'canvas', group: 'views' }] as Referable[];
        const project = { projectId: 'other', name: 'Other' };
        const reached = [
            {
                project,
                items: [
                    { id: 'note', name: 'Note', kind: 'note', canvas: { id: 'c', name: 'Canvas' } },
                    { id: 'odd', name: 'Odd', kind: 'future' }
                ]
            }
        ];
        const items = withReachedProjects(own, { projectId: 'mine', name: 'Mine' }, reached as never);

        expect(items.map((item) => item.section?.id)).toEqual(['mine', 'other']);
        expect(items[1]?.trail?.map((step) => step.name)).toEqual(['Other', 'Canvas']);
    });

    test('with no other project nothing gets a heading', () => {
        const own = [{ id: 'board', name: 'Board', kind: 'canvas', group: 'views' }] as Referable[];

        expect(withReachedProjects(own, { projectId: 'mine', name: 'Mine' }, [])).toBe(own);
    });
});
