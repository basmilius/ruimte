import type { ChatInfo, ChatItem, FromMachine } from '@ruimte/contracts';
import { turnCompletion, type VoiceChatCompletion } from './follow-up.ts';
import { chatWaits } from './session-watch.ts';

/* A chat as a runner holds it: its thread in thread order, and what the chat says of itself now, as a newer machine may send it. */
export interface VoiceChatState {
    items: readonly FromMachine<ChatItem>[];
    info: Pick<FromMachine<ChatInfo>, 'status' | 'activeTurnId' | 'requests' | 'queue'>;
}

export type ChatTurnProgress = { kind: 'settled'; completion: VoiceChatCompletion } | { kind: 'running'; waiting: boolean };

/*
 * Where the turn Voice set going stands. A turn is the one the chat named for that prompt, never the next
 * one that happens to end, and an idle chat is no finished turn. It waits on the person only while the
 * chat runs this very turn and asks for them.
 */
export function chatTurnProgress(chat: VoiceChatState, turnId: string): ChatTurnProgress {
    const completion = turnCompletion({ items: chat.items, activeTurnId: chat.info.activeTurnId }, turnId);
    if (completion !== null) {
        return { kind: 'settled', completion };
    }
    return { kind: 'running', waiting: chat.info.status === 'needs-you' && chat.info.activeTurnId === turnId };
}

/* While the chat still runs the turn, its thread cannot have settled it, so a runner that has to fetch the thread need not. */
export function chatRunsTurn(info: Pick<ChatInfo, 'activeTurnId'>, turnId: string): boolean {
    return info.activeTurnId === turnId;
}

/* What a runner tells the session after it looked at the chat again. */
export type FollowedTurnStep =
    | { kind: 'settled'; completion: VoiceChatCompletion }
    /* The turn started waiting on the person, or the chat asks them something more; `count` numbers the waits of this turn, so each is told once and a later one again. */
    | { kind: 'waits'; count: number; waits: string[] }
    | { kind: 'quiet' };

/*
 * One turn followed to its end, for a runner that looks at the chat on each of its events. A request of any turn of the
 * chat is told, since the followed one may stand queued behind the turn that asks.
 */
export class FollowedTurn {
    #turnId: string;
    // The message in the chat's queue that opens the turn.
    #queuedId: string | null = null;
    #waits = 0;
    #waiting = false;
    readonly #told: Set<string>;

    /* `open` is what the chat asked before Voice followed it, which is no news unless the turn itself waits on it. */
    constructor(turnId: string, open: readonly { requestId: string }[] = []) {
        this.#turnId = turnId;
        this.#told = new Set(open.map((request) => request.requestId));
    }

    get turnId(): string {
        return this.#turnId;
    }

    observe(chat: VoiceChatState): FollowedTurnStep {
        this.#moveWithSteer(chat);
        const progress = chatTurnProgress(chat, this.#turnId);
        if (progress.kind === 'settled') {
            return progress;
        }
        const requests = chat.info.requests ?? [];
        const fresh = requests.filter((request) => !this.#told.has(request.requestId));
        // A card the machine holds the chat for is no request of the chat, so then only the status says it waits.
        const starts = fresh.length > 0 || (progress.waiting && !this.#waiting);
        this.#waiting = requests.length > 0 || progress.waiting;
        for (const request of fresh) {
            this.#told.add(request.requestId);
        }
        if (!starts) {
            return { kind: 'quiet' };
        }
        this.#waits += 1;
        return { kind: 'waits', count: this.#waits, waits: chatWaits(chat.items) };
    }

    /*
     * A steer the CLI takes only after the send answered joins the turn that runs, as an item under the id of its queued
     * message, and the turn the send named never opens.
     */
    #moveWithSteer(chat: VoiceChatState): void {
        this.#queuedId = chat.info.queue?.find((message) => message.turnId === this.#turnId)?.id ?? this.#queuedId;
        if (this.#queuedId === null) {
            return;
        }
        const joined = chat.items.find((item) => item.id === `user-${this.#queuedId}`);
        this.#turnId = joined?.turnId ?? this.#turnId;
    }
}
