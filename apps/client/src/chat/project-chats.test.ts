import { describe, expect, test } from 'bun:test';
import type { ProjectView } from '@ruimte/contracts';
import { projectChats } from '@/chat/project-chats';
import { nodesOfView } from '@/state/view-nodes';

const views: ProjectView[] = [
    {
        id: 'main',
        name: 'Canvas',
        kind: 'canvas',
        nodes: [
            { id: 'planner', kind: 'chat', title: 'Planner', x: 0, y: 0, w: 400, h: 300 },
            { id: 'shell', kind: 'terminal', title: 'dev server', x: 0, y: 400, w: 400, h: 300 }
        ],
        texts: [],
        edges: [],
        layouts: []
    },
    { id: 'notes', kind: 'chat', name: 'Release notes', node: { provider: 'claude' } },
    // The chat an inline edit runs in.
    { id: 'inline', kind: 'chat', name: 'Inline edit', node: {}, hidden: true }
];

describe('projectChats', () => {
    test('lists chat nodes and chat views, and nothing else', () => {
        expect(projectChats(views, nodesOfView)).toEqual([
            { id: 'planner', title: 'Planner' },
            { id: 'notes', title: 'Release notes' }
        ]);
    });
});
