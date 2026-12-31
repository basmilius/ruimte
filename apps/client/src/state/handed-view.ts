import { ChatUiLinkReadingSchema, type ChatUiLinkReading } from '@ruimte/contracts';
import { z } from 'zod';
import { create } from 'zustand';

export interface HandedView {
    /* `endpointKey` of the project the view is in. */
    project: string;
    /* The id of a view, the key of an artifact's tab, a node that waits (`waitKey`), or a link to a file, diff or commit (`uiLinkKey`). */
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

const WAIT_PREFIX = 'wait:';

const HandedWaitSchema = z.object({
    viewId: z.string(),
    nodeId: z.string(),
    // JSON has no Infinity, which stands for a wait without a date.
    since: z
        .number()
        .nullable()
        .transform((since) => since ?? Infinity)
});

/* A node that waits on a person, with the view it stands in and when its wait began. */
export type HandedWait = z.infer<typeof HandedWaitSchema>;

export function waitKey({ viewId, nodeId, since }: HandedWait): string {
    return `${WAIT_PREFIX}${JSON.stringify({ viewId, nodeId, since })}`;
}

export function waitOfKey(key: string): HandedWait | null {
    if (!key.startsWith(WAIT_PREFIX)) {
        return null;
    }

    try {
        return HandedWaitSchema.safeParse(JSON.parse(key.slice(WAIT_PREFIX.length))).data ?? null;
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
