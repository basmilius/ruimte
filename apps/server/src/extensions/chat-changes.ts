/*
 * Which items of a chat changed after a seq, for `chats.read` with `since`. The log of a chat is ADE CORE's and answers only
 * an attach, so the daemon follows the numbered events itself from when it starts. What it cannot answer, it says so, and
 * `chats.read` reads the whole thread.
 */

// Per chat; past it the oldest change goes, and a `since` from before it reads the whole thread.
const MAX_ITEMS = 2_000;
// Chats followed at once; past it the one heard of longest ago goes, and a `since` of it reads the whole thread.
const MAX_CHATS = 500;

interface Followed {
    // Every change after this seq is in `items`.
    from: number;
    last: number;
    // The seq of the last change of each item, oldest first.
    items: Map<string, number>;
}

/* What `chats.read` answers: the thread, or with `since` what changed after it, and the seq to ask from next time. */
export interface ExtensionChatThread {
    text: string;
    seq: number;
    whole: boolean;
}

/* A numbered event of a chat, as `ChatCore` hands it to an observer. */
export interface NumberedChatEvent {
    chatId: string;
    seq?: number | undefined;
    event: { type: string; item?: { id?: unknown } | undefined; itemId?: unknown };
}

export class ChatChanges {
    private readonly chats = new Map<string, Followed>();

    heard({ chatId, seq, event }: NumberedChatEvent): void {
        if (seq === undefined) {
            return;
        }

        // Set again, so the map stays in the order the chats were last heard of.
        const followed = this.chats.get(chatId) ?? { from: seq - 1, last: seq - 1, items: new Map() };

        this.chats.delete(chatId);
        this.chats.set(chatId, followed);

        if (this.chats.size > MAX_CHATS) {
            this.chats.delete(this.chats.keys().next().value as string);
        }

        followed.last = seq;

        if (event.type === 'reset') {
            followed.from = seq;
            followed.items.clear();

            return;
        }

        const id = event.type === 'item' ? event.item?.id : event.type === 'delta' ? event.itemId : undefined;

        if (typeof id !== 'string') {
            return;
        }

        followed.items.delete(id);
        followed.items.set(id, seq);

        if (followed.items.size > MAX_ITEMS) {
            const [oldest, oldestSeq] = followed.items.entries().next().value as [string, number];

            followed.items.delete(oldest);
            followed.from = oldestSeq;
        }
    }

    /* The chat is gone, or stopped: what it said next is followed anew. */
    forget(chatId: string): void {
        this.chats.delete(chatId);
    }

    /* The newest seq heard of a chat, 0 for one nothing was heard of since the daemon started. */
    seqOf(chatId: string): number {
        return this.chats.get(chatId)?.last ?? 0;
    }

    /* The items that changed after `since`, or null when that is from before what is followed or from a stream not reached yet. */
    after(chatId: string, since: number): ReadonlySet<string> | null {
        const followed = this.chats.get(chatId);

        if (followed === undefined || since < followed.from || since > followed.last) {
            return null;
        }

        return new Set([...followed.items].filter(([, seq]) => seq > since).map(([id]) => id));
    }
}
