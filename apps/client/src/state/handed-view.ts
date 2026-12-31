import { ChatUiLinkReadingSchema, type ChatUiLinkReading } from '@ruimte/contracts';
import { z } from 'zod';
import { create } from 'zustand';

export interface HandedView {
    /* `endpointKey` of the project the view is in. */
    project: string;
    /* The id of a view, the key of an artifact's tab, a chat of a design (`designChatKey`), or a link to a file, diff or commit (`uiLinkKey`). */
    viewId: string;
}

const LINK_PREFIX = 'link:';

/* A link as the text another window opens it by, with only what `openUiLink` needs of it. */
export function uiLinkKey({ target, cwd, staged, conflicted, relativePath }: ChatUiLinkReading): string {
    return `${LINK_PREFIX}${JSON.stringify({ state: 'chip', target, cwd, staged, conflicted, relativePath })}`;
}

export function isUiLinkKey(key: string): boolean {
    return key.startsWith(LINK_PREFIX);
}

/* The link of a key, or null for one that does not read. */
export function uiLinkOfKey(key: string): ChatUiLinkReading | null {
    try {
        return ChatUiLinkReadingSchema.safeParse(JSON.parse(key.slice(LINK_PREFIX.length))).data ?? null;
    } catch {
        return null;
    }
}

const DESIGN_CHAT_PREFIX = 'design-chat:';
const DesignChatSchema = z.object({ viewId: z.string(), chatId: z.string() });

/* A design with the chat it opens on, as the text another window opens it by. */
export function designChatKey(viewId: string, chatId: string): string {
    return `${DESIGN_CHAT_PREFIX}${JSON.stringify({ viewId, chatId })}`;
}

export function designChatOfKey(key: string): z.infer<typeof DesignChatSchema> | null {
    if (!key.startsWith(DESIGN_CHAT_PREFIX)) {
        return null;
    }

    try {
        return DesignChatSchema.safeParse(JSON.parse(key.slice(DESIGN_CHAT_PREFIX.length))).data ?? null;
    } catch {
        return null;
    }
}

interface HandedViewStore {
    /* The view another window asked for last, until this one shows it or a person goes somewhere else. */
    held: HandedView | null;
    /* The project whose auxiliary windows the shell has listed, so which views stand in one is known. */
    settled: string | null;
}

export const useHandedView = create<HandedViewStore>(() => ({ held: null, settled: null }));

export function holdHandedView(held: HandedView): void {
    useHandedView.setState({ held });
}

export function dropHandedView(): void {
    if (useHandedView.getState().held !== null) {
        useHandedView.setState({ held: null });
    }
}
