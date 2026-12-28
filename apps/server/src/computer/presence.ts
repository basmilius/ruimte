import type { AgentStatus, ComputerApproval } from '@ruimte/contracts';
import { errorText } from '../error-text.ts';
import type { PresenceState } from './helper-protocol.ts';
import type { PresenceWords } from './overlay-words.ts';

export interface PresenceShow {
    state: PresenceState;
    label?: string;
    // Shown for a moment, then the session ends, the way `done` does.
    ends?: true;
}

interface SessionPresenceOptions {
    nodeId: string;
    /* One presence request; it may fail, which is logged and changes nothing. */
    send: (show: PresenceShow) => Promise<void>;
    words: () => PresenceWords;
    /* Whether the chat or terminal still runs; one that went without a word is closed. */
    alive: () => boolean;
    /* The agent's work is over, or its session went quiet: it lets go of what it held. */
    onEnd: () => void;
    log?: (message: string) => void;
}

function same(a: PresenceShow | null, b: PresenceShow | null): boolean {
    return a?.state === b?.state && a?.label === b?.label && a?.ends === b?.ends;
}

/*
 * What the cursor of one agent shows between its actions, from its first call to an app until its turn
 * ends, its node goes or the session ends. Sends go out one at a time, only on a change and only the
 * newest, and nothing waits for them.
 */
export class SessionPresence {
    private readonly options: SessionPresenceOptions;
    private atWork = false;
    private agentStatus: AgentStatus | null = null;
    private inFlight = 0;
    private atHelper = 0;
    private card: ComputerApproval | null = null;
    private ending: PresenceShow | null = null;
    // The menu bar item and its stop key go with an end, so one that comes while the helper still acts waits for its answer.
    private endAfterCall: PresenceShow | null = null;
    private sent: PresenceShow | null = null;
    private sending = false;

    constructor(options: SessionPresenceOptions) {
        this.options = options;
    }

    get working(): boolean {
        return this.atWork;
    }

    get hasActionInFlight(): boolean {
        return this.atHelper > 0;
    }

    /* The agent goes to work in an app, so from now on its cursor says what it does. */
    begin(): void {
        if (!this.atWork) {
            this.atWork = true;
            this.ending = null;
            this.endAfterCall = null;
        }
    }

    /* A call of this agent is under way: whatever it waits for, the helper or a card, nothing else is shown for it meanwhile. */
    calling(): void {
        this.inFlight++;
    }

    /* The call goes to the helper for an app. */
    acting(): void {
        this.begin();
        this.atHelper++;
        // The helper shows the action itself, so whatever went before has to be said again after it.
        this.sent = null;
    }

    /* The call came back, however it went. */
    acted(): void {
        this.inFlight = Math.max(0, this.inFlight - 1);

        if (this.inFlight === 0) {
            this.atHelper = 0;
        }

        this.endOrFlush();
    }

    /* The helper answered a call that `acting` sent it. */
    answered(): void {
        this.atHelper = Math.max(0, this.atHelper - 1);
        this.endOrFlush();
    }

    /* The cards that stand, of which only its own shows. */
    approvals(cards: ComputerApproval[]): void {
        this.card = cards.find((card) => card.nodeId === this.options.nodeId) ?? null;
        this.flush();
    }

    /* What the chat or terminal is doing, from its hooks or its chat events. */
    status(status: AgentStatus): void {
        this.agentStatus = status;

        if (status === 'exited') {
            this.end({ state: 'end' });
        } else if (status === 'idle') {
            this.end({ state: 'done' });
        } else if (status === 'error') {
            this.end(this.failure());
        } else {
            this.flush();
        }
    }

    /* A chat's turn settled: finished, interrupted by the person, or failed. */
    turnEnded(how: 'done' | 'aborted' | 'error'): void {
        this.agentStatus = 'idle';
        this.end(how === 'done' ? { state: 'done' } : how === 'aborted' ? { state: 'end' } : this.failure());
    }

    closed(): void {
        this.agentStatus = null;
        this.inFlight = 0;
        this.end({ state: 'end' });
    }

    /* The helper ended the session by itself after a quiet while; an agent whose call is still out goes on. */
    helperEnded(): void {
        if (this.atWork && this.inFlight === 0) {
            this.drop();
            this.options.onEnd();
        }
    }

    /* The session went without a word from the agent: the person stopped it, or computer use was turned off. */
    drop(): void {
        this.atWork = false;
        this.ending = null;
        this.endAfterCall = null;
        this.sent = null;
    }

    private failure(): PresenceShow {
        return { state: 'error', label: this.options.words().agentError, ends: true };
    }

    /* An end that waited for the helper goes once it answered; anything else is shown as it stands. */
    private endOrFlush(): void {
        if (this.endAfterCall !== null && this.atHelper === 0) {
            this.end(this.endAfterCall);
        } else {
            this.flush();
        }
    }

    private end(show: PresenceShow): void {
        if (this.atWork && this.atHelper > 0) {
            this.endAfterCall = show;
            return;
        }
        if (this.atWork) {
            this.atWork = false;
            this.endAfterCall = null;
            this.ending = show;
        }
        this.options.onEnd();
        this.flush();
    }

    private desired(): PresenceShow | null {
        if (this.ending !== null) {
            return this.ending;
        }
        if (!this.atWork) {
            return null;
        }
        if (this.card !== null) {
            return { state: 'permission', label: this.options.words().permission(this.card.app.name) };
        }
        if (this.inFlight > 0 || this.atHelper > 0) {
            return null;
        }
        return { state: this.agentStatus === 'needs-you' ? 'waiting' : 'think' };
    }

    private flush(): void {
        if (!this.sending) {
            void this.drain();
        }
    }

    private async drain(): Promise<void> {
        this.sending = true;
        try {
            for (;;) {
                if (this.atWork && !this.options.alive()) {
                    this.closed();
                }
                const want = this.desired();
                if (want === this.ending) {
                    this.ending = null;
                }
                if (want === null || same(want, this.sent)) {
                    return;
                }
                this.sent = want;
                try {
                    await this.options.send(want);
                } catch (error) {
                    (this.options.log ?? console.warn)(`Showing ${want.state} at the computer use cursor failed: ${errorText(error)}`);
                }
            }
        } finally {
            this.sending = false;
        }
    }
}
