const MAX_SENDS = 64;
const MAX_REMEMBERED = 64;

function remember(ids: Set<string>, id: string): void {
    ids.add(id);

    if (ids.size > MAX_REMEMBERED) {
        ids.delete(ids.values().next().value!);
    }
}

interface Send {
    deviceId: string;
    /* The message as it was sent; null for a choice in an answer, whose words only the chat knows. */
    text: string | null;
    /* The title of the card a choice was pressed on. */
    card: string | null;
    /* Null until the chat took the message, which may go out before that. */
    turnId: string | null;
}

/*
 * Which device each prompt of the Home chat came from, so its agent writes to the Home the person asked from. A
 * message may wait in the queue behind another device's, so the device is found again when the message goes out.
 * In memory only: after a restart a turn that goes on has no device, and its agent names one.
 */
export class PromptDevices {
    private sends: Send[] = [];
    // The messages that went out and their turns, so one the thread writes again is no new prompt.
    private readonly items = new Set<string>();
    private readonly turns = new Set<string>();
    private readonly wakes = new Set<string>();
    private waiting: ReadonlySet<string> = new Set();
    /* The turn whose message left the queue last. It goes out at once, before anyone can send another. */
    private leaving: string | null = null;
    private running: string | null = null;

    /* The device of the prompt the chat works on; null for one from elsewhere. */
    get current(): string | null {
        return this.running;
    }

    /* Notes a message before it is sent, since it may go out within the send. `undo` takes it back when the send fails. */
    sending(deviceId: string, text: string | null, card: string | null = null): { sent(turnId: string | undefined): void; undo(): void } {
        const send: Send = { deviceId, text, card, turnId: null };
        this.sends = [...this.sends, send].slice(-MAX_SENDS);
        this.leaving = null;

        const undo = (): void => {
            this.sends = this.sends.filter((candidate) => candidate !== send);
        };

        return {
            sent: (turnId) => {
                const repeated = turnId !== undefined && (this.turns.has(turnId) || this.sends.some((other) => other !== send && other.turnId === turnId));

                // A client that sends again under the same request id is answered with the first send, and nothing goes out for this one.
                if (repeated) {
                    undo();
                }

                send.turnId = turnId ?? null;
            },
            undo
        };
    }

    /* A queued message a person rewrote, on whichever device they did. */
    edited(turnId: string, deviceId: string | null, text: string): void {
        const send = this.sends.find((candidate) => candidate.turnId === turnId);

        if (send !== undefined) {
            send.text = text;
            send.deviceId = deviceId ?? send.deviceId;
        }
    }

    withdrawn(turnId: string): void {
        this.sends = this.sends.filter((send) => send.turnId !== turnId);
    }

    /* The turns of the messages that wait in the queue now. */
    queued(turnIds: readonly string[]): void {
        const next = new Set(turnIds);
        this.leaving = [...this.waiting].find((turnId) => !next.has(turnId)) ?? this.leaving;
        this.waiting = next;
    }

    /* Where a prompt that is about to go out came from. The same words may wait from another device. */
    of(text: string): { deviceId: string; card: string | null } | null {
        const unsent = this.sends.filter((send) => send.turnId === null);

        return (
            this.sends.find((send) => send.turnId !== null && send.turnId === this.leaving && (send.text ?? text) === text) ??
            unsent.find((send) => send.text === text) ??
            unsent.find((send) => send.text === null) ??
            null
        );
    }

    /* The agent began a turn nobody sent, so no device is asking. */
    woke(turnId: string): void {
        if (!this.wakes.has(turnId)) {
            remember(this.wakes, turnId);
            this.running = null;
        }
    }

    /*
     * A message of a person went into the thread, which is when its turn begins or the running one takes it in.
     * `choice` says whether it is a choice in an answer.
     */
    went(itemId: string, turnId: string | null, text: string, choice: boolean): void {
        if (this.items.has(itemId)) {
            return;
        }

        remember(this.items, itemId);

        if (turnId !== null) {
            remember(this.turns, turnId);
        }

        const said = this.sends.filter((candidate) => (candidate.text === null ? choice : candidate.text === text));
        const send =
            said.find((candidate) => candidate.turnId !== null && candidate.turnId === turnId) ??
            said.find((candidate) => candidate.turnId !== null && candidate.turnId === this.leaving) ??
            said.find((candidate) => candidate.turnId === null) ??
            // One the running turn took in is in the thread under that turn, a while after it left the queue.
            said.find((candidate) => !this.waiting.has(candidate.turnId!));

        this.running = send?.deviceId ?? null;
        this.sends = this.sends.filter((candidate) => candidate !== send);
    }
}
