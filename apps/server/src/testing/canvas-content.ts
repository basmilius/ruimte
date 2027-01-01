import type { ProjectContent, ProjectNode } from '@ruimte/contracts';

/* A project with one canvas, `main`, that holds these nodes and no lines. */
export function canvasContent(nodes: ProjectNode[]): ProjectContent {
    return {
        name: 'repo',
        color: '#123456',
        views: [{ kind: 'canvas', id: 'main', name: 'Canvas', nodes, texts: [], edges: [], layouts: [] }]
    };
}

/* A Claude chat in the top row of a canvas. */
export function chatNode(id: string, title: string, x: number): ProjectNode {
    return { id, kind: 'chat', title, x, y: 0, w: 560, h: 640, provider: 'claude', providerFixed: true };
}
