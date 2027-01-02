import { ActionRefusal, type ActionInput } from '@ruimte/actions';
import {
    isCanvasView,
    isChatHostView,
    isChatNode,
    isDesignView,
    isOpenableView,
    nodeChats,
    viewChats,
    type ProjectDesignView,
    type ProjectNode,
    type ProjectView,
    type ViewChat
} from '@ruimte/contracts';
import {
    agentTarget,
    currentTargets,
    looseChatTarget,
    matchAgent,
    matchName,
    namedTargets,
    nodeTarget,
    viewTarget,
    type VoiceNameMatch,
    type VoiceTarget,
    type VoiceTargets
} from '@ruimte/voice';
import type { StoreApi } from 'zustand';
import { projectAgents } from '@/actions/inspection-actions';
import { listedProjects } from '@/actions/project-actions';
import { looseChats } from '@/project/loose-chats';
import { sightOf, visibleNodes } from '@/state/attention';
import { focusedCanvas, type CanvasState } from '@/state/canvas';
import { activeDesignChat, placeOfView, shownChatOfNode, useDesignChat } from '@/state/design-chat';
import { activeViewOf, type DocumentState } from '@/state/document';
import { nodesOfView } from '@/state/view-nodes';

type Scope = NonNullable<ActionInput<'target.resolve'>['scope']>;

function designChatTarget(view: ProjectDesignView, chat: ViewChat): VoiceTarget {
    return { ...viewTarget(view), id: chat.id, name: chat.name, kind: 'chat', viewId: view.id, view: view.name };
}

function nodeChatTarget(node: ProjectNode, chatId: string, view: ProjectView): VoiceTarget {
    const chat = nodeChats(node).find((candidate) => candidate.id === chatId);
    return { ...nodeTarget(node, view), id: chatId, name: chat?.name ?? node.title, kind: 'chat' };
}

function nodesInScope(canvas: CanvasState, scope: Scope): ProjectNode[] {
    if (scope === 'selected') {
        return canvas.selection.map((id) => canvas.nodes[id]).filter((node): node is ProjectNode => node !== undefined);
    }
    const shown = Object.values(canvas.nodes).filter((node) => !canvas.hidden.has(node.id));
    if (scope === 'all') {
        return shown;
    }
    const inSight = new Set(visibleNodes(sightOf(canvas), { readable: false }));
    return shown.filter((node) => inSight.has(node.id));
}

export function resolveTarget(document: StoreApi<DocumentState>, input: ActionInput<'target.resolve'>): VoiceTargets {
    const { target, names, nodeKind, scope, machine } = input;
    const state = document.getState();
    const active = activeViewOf(state);
    const canvas = active && isCanvasView(active) ? focusedCanvas().getState() : null;
    if (target === 'view') {
        if (names === null) {
            return currentTargets(target, active ? [viewTarget(active)] : []);
        }
        const views = state.views.filter(isOpenableView).map(viewTarget);
        return namedTargets(target, names, (name) => matchName(name, views));
    }
    if (target === 'node') {
        if (!active || !canvas) {
            throw new ActionRefusal('inactive-canvas', 'Open a canvas before resolving its nodes.');
        }
        const nodes = nodesInScope(canvas, scope ?? (names === null ? 'selected' : 'all'))
            .filter((node) => nodeKind === null || node.kind === nodeKind)
            .map((node) => nodeTarget(node, active));
        return names === null ? currentTargets(target, nodes) : namedTargets(target, names, (name) => matchName(name, nodes));
    }
    if (target === 'chat') {
        if (names === null) {
            if (active && isDesignView(active)) {
                const chatId = activeDesignChat(placeOfView(active), useDesignChat.getState().picked);
                return currentTargets(target, [
                    designChatTarget(
                        active,
                        viewChats(active).find((chat) => chat.id === chatId)!
                    )
                ]);
            }
            if (active && isChatHostView(active)) {
                return currentTargets(target, [viewTarget(active)]);
            }
            const selected = canvas && active ? nodesInScope(canvas, 'selected').filter(isChatNode) : [];
            return currentTargets(target, active ? selected.map((node) => nodeChatTarget(node, shownChatOfNode(node)!, active)) : []);
        }
        const chats = state.views.flatMap((view) => {
            if (isDesignView(view)) {
                return viewChats(view).map((chat) => designChatTarget(view, chat));
            }
            if (isChatHostView(view)) {
                return [{ ...viewTarget(view), viewId: view.id, view: view.name }];
            }
            if (!isCanvasView(view)) {
                return [];
            }
            return nodesOfView(view).flatMap((node) => nodeChats(node).map((chat) => nodeChatTarget(node, chat.id, view)));
        });
        const everyChat = [...chats, ...looseChats().map(looseChatTarget)];
        return namedTargets(target, names, (name) => matchName(name, everyChat));
    }
    if (target === 'agent') {
        const agents = projectAgents(document);
        if (names === null) {
            return currentTargets(target, agents.filter((agent) => agent.selected).map(agentTarget));
        }
        const targets = [...agents.map(agentTarget), ...looseChats().map(looseChatTarget)];
        return namedTargets(target, names, (name) => matchAgent(name, targets));
    }
    const projects = listedProjects();
    const projectTargets = (rows: typeof projects): VoiceTarget[] =>
        rows.map((row) => ({ id: row.projectId, name: row.name, kind: 'project', viewId: null, view: null, endpointId: row.endpointId, machine: row.machine }));
    // A project in use wins over one under Recent that shares its name.
    const inUseFirst = (rows: typeof projects) => (name: string) => {
        const open = matchName(name, projectTargets(rows.filter((row) => !row.recent)));
        return open.status === 'missing' ? matchName(name, projectTargets(rows)) : open;
    };
    if (names === null) {
        return currentTargets(target, projectTargets(projects.filter((row) => row.active)));
    }
    if (machine === null) {
        return namedTargets(target, names, inUseFirst(projects));
    }
    const machines: VoiceTarget[] = [...new Map(projects.map((row) => [row.endpointId, row.machine])).entries()].map(([endpointId, label]) => ({
        id: endpointId,
        name: label,
        kind: 'machine',
        viewId: null,
        view: null,
        endpointId,
        machine: label
    }));
    const onMachine = machines.find((row) => row.id === machine) ?? null;
    const matched: VoiceNameMatch<VoiceTarget> = onMachine ? { status: 'found', value: onMachine } : matchName(machine, machines);
    if (matched.status !== 'found') {
        return {
            target,
            found: [],
            ambiguous: matched.status === 'ambiguous' ? [{ name: machine, candidates: matched.candidates }] : [],
            missing: matched.status === 'missing' ? [machine] : []
        };
    }
    return namedTargets(target, names, inUseFirst(projects.filter((row) => row.endpointId === matched.value.id)));
}
