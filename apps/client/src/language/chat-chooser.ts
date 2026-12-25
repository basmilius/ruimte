import {
    isCanvasView,
    isChatHostView,
    isUnlistedView,
    viewChats,
    type AgentKind,
    type ProjectNode,
    type ProjectView,
    type SplitLayout,
    type ViewChat,
    designNodeChats
} from '@ruimte/contracts';
import { create } from 'zustand';
import { useChatDrawers } from '@/extensions/drawn-chats';
import type { SelectionOffer } from '@/language/selection-to-chat';
import { viewIdsIn } from '@/layout/split';
import { useProjectSource } from '@/project/project-source';
import { useDocument } from '@/state/document';
import type { NodesOfView } from '@/state/view-nodes';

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
    nodesOf: NodesOfView<Pick<ProjectNode, 'id' | 'kind' | 'chats'>>,
    layout: SplitLayout | null
): Set<string> {
    const inCells = new Set(layout === null ? [] : viewIdsIn(layout));
    const open = new Set<string>();
    for (const view of views) {
        if (!inCells.has(view.id)) {
            continue;
        }
        if (isChatHostView(view)) {
            for (const chat of viewChats(view)) {
                open.add(chat.id);
            }
        } else if (isCanvasView(view)) {
            for (const node of nodesOf(view)) {
                if (node.kind === 'chat' || node.kind === 'design') {
                    open.add(node.id);
                }
                for (const chat of designNodeChats(node)) {
                    open.add(chat.id);
                }
            }
        }
    }
    return open;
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
    return chooserSections(chooserChats(source.views, source.nodesOf, draws), linkedIds, chatsOpenHere(source.views, source.nodesOf, layout));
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
