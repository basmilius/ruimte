import { isInFloatingLayer } from '@adecore/ui';
import { isCanvasView, isChatHostView, isDesignView, type ProjectView } from '@ruimte/contracts';
import { focusedCanvas } from '@/state/canvas';
import { activeDesignChat, listsDesignChats, placeOfView, shownChatOfNode, useDesignChat } from '@/state/design-chat';
import { activeViewOf, useDocument } from '@/state/document';
import { endpointKey } from '@/state/keys';
import { endpointOfNodeId } from '@/state/node-endpoint';

/* The chat a view of its own has on screen: a chat view's, the one a design has in front, or none, as while a design lists its chats. */
function shownChatOf(view: ProjectView): string | null {
    if (isDesignView(view)) {
        return listsDesignChats(view.id) ? null : activeDesignChat(placeOfView(view), useDesignChat.getState().picked);
    }
    return isChatHostView(view) ? view.id : null;
}

/* The chat a node has on screen; none while a design lists its chats. */
export function chatOnScreenOf(node: Parameters<typeof shownChatOfNode>[0]): string | null {
    return listsDesignChats(node.id) ? null : shownChatOfNode(node);
}

/* The chat a command means: a chat view in the focused cell, or on its canvas the chat node with the keyboard, else the one selected alone. */
export function focusedChatId(): string | null {
    const view = activeViewOf(useDocument.getState());
    if (view === null) {
        return null;
    }
    if (!isCanvasView(view)) {
        return shownChatOf(view);
    }
    const { bodyFocusId, selection, nodes } = focusedCanvas().getState();
    const id = bodyFocusId ?? (selection.length === 1 ? selection[0]! : null);
    const node = id === null ? undefined : nodes[id];
    return node === undefined ? null : chatOnScreenOf(node);
}

/* The chat a node shows, as `shownChatOfNode` answers, drawn again when a person picks another chat of a design. */
export function useShownChatOfNode(node: Parameters<typeof shownChatOfNode>[0] | undefined): string | null {
    return useDesignChat(() => (node === undefined ? null : shownChatOfNode(node)));
}

/* That chat with the key its composer registers under, on the machine the chat runs on, so a menu row and its shortcut reach the same composer. */
export function focusedChat(): { id: string; key: string } | null {
    const id = focusedChatId();
    return id === null ? null : { id, key: endpointKey(endpointOfNodeId(id), id) };
}

export function focusedChatComposerKey(): string | null {
    return focusedChat()?.key ?? null;
}

/*
 * A press on the canvas's toolbar leaves `bodyFocusId` as it was, so a key asks the page whether the
 * focus went to an element outside that node. Text without a focusable element leaves it on the body,
 * and a palette or menu above the canvas gives the focus back to the node once it closes.
 */
function focusLeftNode(nodeId: string): boolean {
    const active = document.activeElement;
    if (active === null || active === document.body || isInFloatingLayer(active)) {
        return false;
    }
    return active.closest(`[data-node-id="${CSS.escape(nodeId)}"]`) === null;
}

/*
 * The chat the keyboard is in, keyed on the machine it runs on: a chat view whose body has it, or the
 * chat node with it. Narrower than `focusedChatId`, since a chat that is only selected leaves the arrow
 * keys and Escape to the canvas.
 */
export function keyboardChatKey(): string | null {
    const documentState = useDocument.getState();
    const view = activeViewOf(documentState);
    if (view === null) {
        return null;
    }
    if (!isCanvasView(view)) {
        const chat = documentState.bodyFocused ? shownChatOf(view) : null;
        return chat === null ? null : endpointKey(endpointOfNodeId(chat), chat);
    }
    const { bodyFocusId, nodes } = focusedCanvas().getState();
    const node = bodyFocusId === null || focusLeftNode(bodyFocusId) ? undefined : nodes[bodyFocusId];
    const chat = node === undefined ? null : chatOnScreenOf(node);
    // A later chat of a design node runs where its node does.
    return chat === null ? null : endpointKey(endpointOfNodeId(bodyFocusId!), chat);
}
