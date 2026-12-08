/*
 * What an extension does when a person asks to see a chat it draws itself (`agents.onShow`), by extension id. It lives
 * this low so `revealNode` reaches it without importing the extension host.
 */
type Show = (chatId: string) => void;

const shows = new Map<string, Set<Show>>();

export function onDrawnChatShow(extensionId: string, show: Show): () => void {
    const group = shows.get(extensionId) ?? new Set<Show>();

    group.add(show);
    shows.set(extensionId, group);

    return () => {
        group.delete(show);
    };
}

/* Whether the extension took it; without a listener the chat opens as a view of its own. */
export function showDrawnChat(extensionId: string, chatId: string): boolean {
    const group = shows.get(extensionId);

    if (group === undefined || group.size === 0) {
        return false;
    }

    for (const show of group) {
        try {
            show(chatId);
        } catch (e) {
            console.error(`${extensionId} failed to show a chat`, e);
        }
    }

    return true;
}
