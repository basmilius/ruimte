import type { ActionOutput } from '@ruimte/actions';
import type { ProjectNode, ProjectView } from '@ruimte/contracts';
import { matchName, resolveNames, type VoiceNameMatch } from './names.ts';

/* What a window and a machine answer alike when the model names something: the answer of `target.resolve`. */
export type VoiceTargets = ActionOutput<'target.resolve'>;
export type VoiceTarget = VoiceTargets['found'][number];

const UNPLACED = { endpointId: null, machine: null };

export function viewTarget(view: ProjectView): VoiceTarget {
    return { id: view.id, name: view.name ?? view.id, kind: view.kind, viewId: null, view: null, ...UNPLACED };
}

export function nodeTarget(node: ProjectNode, view: ProjectView): VoiceTarget {
    return { id: node.id, name: node.title, kind: node.kind, viewId: view.id, view: view.name ?? view.id, ...UNPLACED };
}

export function agentTarget({ id, name, kind, viewId, view }: Pick<VoiceTarget, 'id' | 'name' | 'kind' | 'viewId' | 'view'>): VoiceTarget {
    return { id, name, kind, viewId, view, ...UNPLACED };
}

/* An AI Chat outside any project, with the Chats project it stands in: its id works from everywhere, and showing it takes a switch. */
export function looseChatTarget(chat: { id: string; name: string; projectId: string; project: string; endpointId: string; machine: string }): VoiceTarget {
    const { id, name, projectId, project, endpointId, machine } = chat;

    return { id, name, kind: 'chat', viewId: id, view: project, endpointId, machine, projectId };
}

export function currentTargets(target: VoiceTargets['target'], found: VoiceTarget[]): VoiceTargets {
    return { target, found, ambiguous: [], missing: [] };
}

export function namedTargets(target: VoiceTargets['target'], names: readonly string[], match: (name: string) => VoiceNameMatch<VoiceTarget>): VoiceTargets {
    return { target, ...resolveNames(names, match) };
}

/* An agent by its id, else by its name with the view it is in, else by its name alone. */
export function matchAgent(name: string, agents: readonly VoiceTarget[]): VoiceNameMatch<VoiceTarget> {
    const exact = agents.find((agent) => agent.id === name);

    if (exact) {
        return { status: 'found', value: exact };
    }

    const qualified = matchName(name, agents, (agent) => `${agent.name} (${agent.view})`);

    return qualified.status === 'found' ? qualified : matchName(name, agents);
}
