import {
    isChatHostView,
    isUnlistedView,
    viewChats,
    type AgentKind,
    type ProjectNode,
    type ProjectView,
    type SplitLayout,
    type ViewChat,
    type Worktree,
    designNodeChats
} from '@ruimte/contracts';
import { create } from 'zustand';
import type { SelectionOffer } from '@/chat-offer/selection-to-chat';
import { useChatDrawers } from '@/extensions/drawn-chats';
import { viewIdsIn } from '@/layout/split';
import { isInFolder } from '@/paths/file-path';
import { useProjectSource } from '@/project/project-source';
import { useDocument } from '@/state/document';
import { chatWrittenTo, useHiddenAgents, type HiddenAgent } from '@/state/hidden-agents';
import type { NodesOfView } from '@/state/view-nodes';
import { worktreeOfPath } from '@/worktree-rules/worktree-rows';

export interface ChooserChat {
    readonly id: string;
    readonly title: string;
    /* Absent where the node names no CLI yet. */
    readonly provider: AgentKind | null;
    /* The folder it works in, absent for the project folder itself. */
    readonly cwd?: string;
}

/* The three lists of the chooser, each left out of the menu when empty. */
interface ChooserSections {
    readonly linked: readonly ChooserChat[];
    readonly here: readonly ChooserChat[];
    readonly others: readonly ChooserChat[];
}

type ChooserNode = Pick<ProjectNode, 'id' | 'kind' | 'title' | 'provider' | 'cwd' | 'chats'>;

function chooserChatOf({ id, name, node }: ViewChat): ChooserChat {
    return { id, title: name, provider: node.provider ?? null, cwd: node.cwd };
}

/* Every chat of the project with the CLI it runs, node or view, in sidebar order. */
export function chooserChats(views: readonly ProjectView[], nodesOf: NodesOfView<ChooserNode>, draws?: (extensionId: string) => boolean): ChooserChat[] {
    return views.flatMap((view): ChooserChat[] => {
        if (isChatHostView(view)) {
            return isUnlistedView(view, draws) ? [] : viewChats(view).map(chooserChatOf);
        }
        return nodesOf(view).flatMap((node) =>
            node.kind === 'chat' || node.kind === 'design'
                ? [{ id: node.id, title: node.title, provider: node.provider ?? null, cwd: node.cwd }, ...designNodeChats(node).map(chooserChatOf)]
                : []
        );
    });
}

/*
 * The chats a person can see right now: a chat view in a cell, or a chat node on a canvas in a cell.
 * A canvas that is in a cell but panned away still counts, since it is one tap from the screen.
 */
export function chatsOpenHere(
    views: readonly ProjectView[],
    nodesOf: NodesOfView<ChooserNode>,
    layout: SplitLayout | null,
    draws?: (extensionId: string) => boolean
): Set<string> {
    const inCells = new Set(layout === null ? [] : viewIdsIn(layout));
    const shown = views.filter((view) => inCells.has(view.id));

    return new Set(chooserChats(shown, nodesOf, draws).map((chat) => chat.id));
}

/* Linked chats first, in the order of their lines; the open ones next, then the rest, each in sidebar order. */
export function chooserSections(chats: readonly ChooserChat[], linkedIds: readonly string[], openIds: ReadonlySet<string>): ChooserSections {
    const byId = new Map(chats.map((chat) => [chat.id, chat]));
    const linked = linkedIds.flatMap((id) => byId.get(id) ?? []);
    const taken = new Set(linked.map((chat) => chat.id));
    const rest = chats.filter((chat) => !taken.has(chat.id));
    return {
        linked,
        here: rest.filter((chat) => openIds.has(chat.id)),
        others: rest.filter((chat) => !openIds.has(chat.id))
    };
}

export function useChooserSections(linkedIds: readonly string[]): ChooserSections {
    const source = useProjectSource();
    const layout = useDocument((s) => s.layout);
    const draws = useChatDrawers();
    return chooserSections(chooserChats(source.views, source.nodesOf, draws), linkedIds, chatsOpenHere(source.views, source.nodesOf, layout, draws));
}

/* A hidden agent with the chats around it: the one that opened it and the one whose draft gets what is written for it, null where the project has none. */
export interface AgentChat extends HiddenAgent {
    readonly opener: ChooserChat | null;
    readonly goesTo: ChooserChat | null;
}

export function agentChats(hidden: readonly HiddenAgent[], chats: readonly ChooserChat[]): AgentChat[] {
    const byId = new Map([...chats, ...hidden].map((chat) => [chat.id, chat]));

    return hidden.map((agent) => ({ ...agent, opener: byId.get(agent.openedBy) ?? null, goesTo: byId.get(chatWrittenTo(agent.id, hidden)) ?? null }));
}

export function useAgentChats(): AgentChat[] {
    const source = useProjectSource();
    const hidden = useHiddenAgents();

    return agentChats(hidden, chooserChats(source.views, source.nodesOf));
}

/* Every chat a person can write to about its work: the chats of the project and the hidden agents. */
export function writableChats(chats: readonly ChooserChat[], hidden: readonly HiddenAgent[]): ChooserChat[] {
    return [...chats, ...agentChats(hidden, chats).filter((agent) => agent.goesTo !== null)];
}

export function useAnyChat(chatId: string): ChooserChat | undefined {
    return useChatsById().get(chatId);
}

/* Every chat of the project and every hidden agent, for a list that names one per row. */
export function useChatsById(): ReadonlyMap<string, ChooserChat> {
    const source = useProjectSource();
    const hidden = useHiddenAgents();
    // Backwards, so the first of two under one id is the one that stays.
    const chats = writableChats(chooserChats(source.views, source.nodesOf), hidden).reverse();

    return new Map(chats.map((chat) => [chat.id, chat]));
}

/*
 * The chat of a worktree: the one it was made for, else the only one that works in it. The machine names no chat
 * for a worktree a person made, such as the one of New chat in worktree.
 */
export function chatOfWorktree<T extends Pick<ChooserChat, 'id' | 'cwd'>>(chats: readonly T[], worktree: Worktree): T | null {
    const inside = chats.filter((chat) => chat.id === worktree.nodeId || worktreeOfPath([worktree], chat.cwd) !== null);

    return inside.find((chat) => chat.id === worktree.nodeId) ?? (inside.length === 1 ? inside[0]! : null);
}

/* The hidden agents a chooser offers for text from `folder`: the ones at work, and in a folder of its own also the ones that finished there. */
export function agentsToOffer(agents: readonly AgentChat[], folder: string | null): AgentChat[] {
    return agents.filter((agent) => agent.goesTo !== null && (agent.working || (folder !== null && agent.cwd !== undefined && isInFolder(agent.cwd, folder))));
}

interface ChatChooserState {
    /* What is being offered and where the menu stands, in the page's pixels; null while it is closed. */
    readonly request: { readonly offer: SelectionOffer; readonly x: number; readonly y: number } | null;
    open(offer: SelectionOffer, at: { x: number; y: number }): void;
    close(): void;
}

export const useChatChooser = create<ChatChooserState>((set) => ({
    request: null,
    open: (offer, at) => set({ request: { offer, x: at.x, y: at.y } }),
    close: () => set({ request: null })
}));
