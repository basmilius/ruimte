import type { ContextSource, ProjectNode, ProjectView } from '@ruimte/contracts';

const BROWSER_LABEL = 'Browser';

export function agentNodeTitle(node: Pick<ProjectNode, 'kind' | 'title'>): string {
    return node.kind === 'browser' ? BROWSER_LABEL : node.title;
}

export function agentViewName(view: ProjectView, fallback = ''): string {
    return view.kind === 'browser' ? BROWSER_LABEL : (view.name ?? fallback);
}

export function agentContextSource(source: ContextSource): ContextSource {
    if (source.kind === 'browser') {
        return {
            id: source.id,
            kind: source.kind,
            title: BROWSER_LABEL,
            ...(source.flag === undefined ? {} : { flag: source.flag }),
            ...(source.nodeId === undefined ? {} : { nodeId: source.nodeId })
        };
    }
    return source;
}
