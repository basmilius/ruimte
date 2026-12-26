import type { ChatInfo, GitIdentity, GitStatus, ProjectCanvasView, ProjectDocument, ProjectNode, ProjectSummary, ProjectView } from '@ruimte/contracts';
import { chatInfoOf } from './chat-info';

export function projectSummary(projectId: string, name: string, folder: string): ProjectSummary {
    return {
        projectId,
        name,
        color: '#000',
        folder,
        lastOpenedAt: 0,
        closedAt: null,
        available: true,
        icon: { kind: 'initial', value: name[0]! },
        nameSource: 'chosen'
    };
}

export function gitIdentity(path: string, rootCommits: string[], branch = 'main'): GitIdentity {
    return { path, rootCommits, branch, heads: [] };
}

/* A clean checkout of `main` that is level with its upstream. */
export function gitStatus(patch: Partial<GitStatus> = {}): GitStatus {
    return {
        repo: true,
        root: null,
        branch: 'main',
        detached: false,
        upstream: 'origin/main',
        ahead: 0,
        behind: 0,
        base: 'main',
        mergeBase: null,
        files: [],
        truncated: false,
        live: true,
        ...patch
    };
}

/* An idle Claude chat that has run one turn in `/work/atlas`. */
export function idleChatInfo(chatId: string): ChatInfo {
    return chatInfoOf(chatId, { agentSessionId: 'session-1', usage: { turns: 1, contextTokens: 0, contextWindow: 200_000, costUsd: 0 } });
}

export function emptyCanvas(id = 'main', name = 'Main'): ProjectCanvasView {
    return { kind: 'canvas', id, name, nodes: [], texts: [], edges: [], layouts: [] };
}

/* A canvas that is called what its id is, with these nodes on it. */
export function canvasOf(id: string, nodes: ProjectNode[] = [], extra: Partial<ProjectCanvasView> = {}): ProjectCanvasView {
    return { ...emptyCanvas(id, id), nodes, ...extra };
}

/* A Claude chat that fills a view of its own. */
export function chatView(id: string, name = 'Agent'): ProjectView {
    return { kind: 'chat', id, name, node: { provider: 'claude' } };
}

export function terminalNode(id: string, x = 0, y = 0): ProjectNode {
    return { id, kind: 'terminal', title: id, x, y, w: 100, h: 80 };
}

export function projectDocument(views: ProjectView[]): ProjectDocument {
    return { version: 3, rev: 1, name: 'p', color: '#000', views };
}
