import type { ProjectDocument, ProjectNode } from '@ruimte/contracts';
import { canvasOf } from './project-fixtures';

function nodeOf(id: string, kind: 'file' | 'chat', x: number, extra: Partial<ProjectNode> = {}): ProjectNode {
    return { id, kind, title: id, x, y: 0, w: 300, h: 200, ...extra };
}

/* A project with one canvas: the file node `score`, a chat node per id in `chats`, and a line per pair in `edges`. */
export function scoreDocument(chats: string[], edges: Array<[string, string]>): ProjectDocument {
    const nodes = [nodeOf('score', 'file', 0, { path: 'src/score.ts' }), ...chats.map((id, index) => nodeOf(id, 'chat', 600 + index * 400))];
    const lines = edges.map(([from, to], index) => ({ id: `e${index}`, from, to }));

    return { version: 3, rev: 1, name: 'Atlas', color: '#000', views: [canvasOf('main', nodes, { edges: lines })] };
}
