/* The item of Ruimte in the menu bar of macOS. The agents in its menu are the ones of `setAgentActivity`. */
export interface MenuBarBridge {
    /* Whether the item is there, which holds for the whole app. It stays away until a page said so. */
    show(shown: boolean): void;
    /* A person picked an agent in the menu, by the id this window gave it. The window is in front by then. */
    onOpen(listener: (id: string) => void): () => void;
}
