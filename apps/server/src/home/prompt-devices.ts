import type { ChatUiChoiceOrigin } from '@ruimte/contracts';

const MAX_ORIGINS = 256;
const MAX_REMEMBERED = 64;

function remember(ids: Set<string>, id: string): void {
    ids.add(id);

    if (ids.size > MAX_REMEMBERED) {
        ids.delete(ids.values().next().value!);
    }
}

/* What tells a message apart from every other, on its send, in the queue and in the thread: its request id, or the block it answers. */
export interface MessageIdentity {
    requestId?: string;
    uiChoice?: Pick<ChatUiChoiceOrigin, 'itemId' | 'blockId' | 'revision'>;
}

function keyOf({ requestId, uiChoice }: MessageIdentity): string | null {
    if (uiChoice !== undefined) {
        return JSON.stringify([uiChoice.itemId, uiChoice.blockId, uiChoice.revision]);
    }

    return requestId ?? null;
}

/* Where a message came from: null for a client that is no device, and the title of the card a choice was pressed on. */
export interface PromptOrigin {
    deviceId: string | null;
    card: string | null;
}

const UNKNOWN: PromptOrigin = { deviceId: null, card: null };

/* The one origin all of these have, or null when they differ. */
function agreed(origins: readonly PromptOrigin[]): PromptOrigin | null {
    const [first, ...others] = origins;

    return first !== undefined && others.every((other) => other.deviceId === first.deviceId && other.card === first.card) ? first : null;
}

interface QueuedMessage {
    id: string;
    key: string | null;
    text: string;
}

/*
 * Which device each prompt of the Home chat came from, so its agent writes to the Home the person asked from. A
 * message is followed by its identity, never by its words, which two devices may send at once. In memory only:
 * after a restart a turn that goes on has no device, and its agent names one.
 */
export class PromptDevices {
    private readonly origins = new Map<string, PromptOrigin>();
    /* The sends the chat has not shown in its queue or thread yet; `text` is null for a choice, whose words only the chat knows. */
    private readonly underway = new Set<{ key: string; text: string | null; origin: PromptOrigin }>();
    // The messages that went out, so one the thread writes again is no new prompt.
    private readonly items = new Set<string>();
    private readonly wakes = new Set<string>();
    private queue: readonly QueuedMessage[] = [];
    /* The message that just joined or left the queue, until the current step of the chat ends. */
    private moved: QueuedMessage | null = null;
    private running: string | null = null;

    /* The device of the prompt the chat works on; null for one from elsewhere. */
    get current(): string | null {
        return this.running;
    }

    /* Notes a message before it is sent, since it may go out within the send. The answer is called once the send ended. */
    sending(message: MessageIdentity, origin: PromptOrigin, text: string | null): (sent: boolean) => void {
        const key = keyOf(message);

        if (key === null) {
            return () => undefined;
        }

        const send = { key, text, origin };
        const underway = this.originsUnderway(key);

        // What the chat took already stays with whom it came from.
        if (underway.length > 0 || !this.origins.has(key)) {
            // Two devices may press the same choice at once, and the chat takes one of them without saying whose.
            this.keep(key, agreed([...underway, origin]) ?? UNKNOWN);
        }

        this.underway.add(send);

        return (sent) => {
            this.underway.delete(send);

            // A send that failed may still wait in the queue, for the person to send again.
            if (sent || this.queue.some((queued) => queued.key === key)) {
                return;
            }

            const others = this.originsUnderway(key);

            if (others.length === 0) {
                this.origins.delete(key);
            } else {
                this.keep(key, agreed(others) ?? UNKNOWN);
            }
        };
    }

    /* A queued message a person rewrote, on whichever device they did. */
    edited(message: MessageIdentity, deviceId: string | null): void {
        const key = keyOf(message);
        const known = key === null ? undefined : this.origins.get(key);

        if (key !== null && known !== undefined && deviceId !== null) {
            this.keep(key, { ...known, deviceId });
        }
    }

    withdrawn(message: MessageIdentity): void {
        this.origins.delete(keyOf(message) ?? '');
    }

    /* The messages that wait in the queue now. */
    queued(messages: ReadonlyArray<MessageIdentity & { id: string; text: string }>): void {
        const before = this.queue;
        this.queue = messages.map((message) => ({ id: message.id, key: keyOf(message), text: message.text }));
        const without = (others: readonly QueuedMessage[]) => (message: QueuedMessage) => !others.some((other) => other.id === message.id);
        const moved = this.queue.findLast(without(before)) ?? before.find(without(this.queue));

        for (const { key } of this.queue) {
            this.arrived(key);
        }

        if (moved === undefined) {
            return;
        }

        this.moved = moved;

        // A message goes out in the same step in which it leaves the queue or steers from it, so after that step nothing follows from it.
        queueMicrotask(() => {
            if (this.moved === moved) {
                this.moved = null;
            }
        });
    }

    /* Where a prompt that is about to go out came from. Null when its words alone would have to tell two devices apart. */
    of(text: string): PromptOrigin | null {
        if (this.moved?.text === text) {
            return this.originOf(this.moved.key);
        }

        return agreed([...this.underway].filter((send) => (send.text ?? text) === text).map((send) => send.origin));
    }

    /* The agent began a turn nobody sent, so no device is asking. */
    woke(turnId: string): void {
        if (!this.wakes.has(turnId)) {
            remember(this.wakes, turnId);
            this.running = null;
        }
    }

    /* A message of a person went into the thread, which is when its turn begins or the running one takes it in. */
    went(message: MessageIdentity & { id: string }): void {
        if (this.items.has(message.id)) {
            return;
        }

        remember(this.items, message.id);
        const key = keyOf(message);
        this.running = this.originOf(key)?.deviceId ?? null;
        this.arrived(key);
        this.origins.delete(key ?? '');
    }

    private originsUnderway(key: string): PromptOrigin[] {
        return [...this.underway].filter((send) => send.key === key).map((send) => send.origin);
    }

    private originOf(key: string | null): PromptOrigin | null {
        return (key === null ? undefined : this.origins.get(key)) ?? null;
    }

    private keep(key: string, origin: PromptOrigin): void {
        this.origins.set(key, origin);

        if (this.origins.size > MAX_ORIGINS) {
            this.origins.delete(this.origins.keys().next().value!);
        }
    }

    private arrived(key: string | null): void {
        for (const send of this.underway) {
            if (send.key === key) {
                this.underway.delete(send);
            }
        }
    }
}
