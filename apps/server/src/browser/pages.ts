import { randomUUID } from 'node:crypto';
import { BROWSER_ASK_TIMEOUT_MS, type BrowserDriveAction, type BrowserDriveResult, type BrowserControlHold, type BrowserPageState } from '@ruimte/contracts';
import { ClientSinks } from '../client-sinks.ts';
import type { SessionEvent, SessionSink } from '../wire.ts';
import type { BrowserControlRecipient } from './control.ts';
import type { DriveOutcome } from './drive.ts';

/*
 * The pages this machine does not run itself. In the desktop shell a browser node is a <webview>
 * inside the client, so the daemon only knows it because that client says so: it holds the page and
 * reports where it stands. An agent's tool goes back out over the same link, and the client that
 * holds the page answers under the `askId` it was asked with.
 *
 * Agent calls name the registered recipient. A legacy ask with ambiguous holders is withheld.
 */
export class BrowserPages {
    private readonly sinks = new ClientSinks();
    /* Per node, the clients that have it open and where each says the page stands. */
    private readonly pages = new Map<string, Map<string, { state: BrowserPageState; pageId?: string }>>();
    private readonly asks = new Map<
        string,
        {
            clientId: string;
            browserId: string;
            recipient?: BrowserControlRecipient;
            deadline: number;
            finish(result: BrowserDriveResult | null): void;
        }
    >();
    private readonly timeoutMs: number;

    constructor(timeoutMs: number = BROWSER_ASK_TIMEOUT_MS) {
        this.timeoutMs = timeoutMs;
    }

    subscribe(clientId: string, sink: SessionSink): () => void {
        return this.sinks.subscribe(clientId, sink);
    }

    hold(clientId: string, state: BrowserPageState, control?: BrowserControlHold): void {
        const byClient = this.pages.get(state.browserId) ?? new Map();
        byClient.set(clientId, { state, pageId: control?.pageId });
        this.pages.set(state.browserId, byClient);
    }

    release(clientId: string, browserId: string): void {
        const byClient = this.pages.get(browserId);
        if (!byClient) {
            return;
        }
        byClient.delete(clientId);
        for (const ask of this.asks.values()) {
            if (ask.clientId === clientId && ask.browserId === browserId) {
                ask.finish(null);
            }
        }
        if (byClient.size === 0) {
            this.pages.delete(browserId);
        }
    }

    /* A client that went away takes every page it held with it; a socket never says goodbye per node. */
    detachAll(clientId: string): void {
        for (const browserId of [...this.pages.keys()]) {
            this.release(clientId, browserId);
        }
    }

    /* Where the page stood when a client last said so; null when no client holds it. */
    state(browserId: string, recipient?: BrowserControlRecipient): BrowserPageState | null {
        const holders = this.pages.get(browserId);
        if (!recipient) {
            return holders?.values().next().value?.state ?? null;
        }
        const held = holders?.get(recipient.clientId);
        return held?.pageId === recipient.binding.pageId ? held.state : null;
    }

    revoke(recipient: BrowserControlRecipient): void {
        for (const ask of this.asks.values()) {
            if (ask.recipient === recipient) {
                ask.finish(null);
            }
        }
    }

    async drive(browserId: string, action: BrowserDriveAction, recipient?: BrowserControlRecipient): Promise<DriveOutcome | null> {
        const holders = this.pages.get(browserId);
        const clientId = recipient?.clientId ?? (holders?.size === 1 ? holders.keys().next().value : undefined);
        if (!clientId || !holders?.has(clientId)) {
            return null;
        }
        const deadline = Date.now() + this.timeoutMs;
        // New clients bind legacy actions to the same live generation without changing the legacy message shape.
        const nonce = randomUUID();
        const askId = recipient ? `control:${recipient.binding.generation}:${deadline}:${nonce}` : nonce;
        const answer = new Promise<BrowserDriveResult | null>((resolve) => {
            const timer = setTimeout(() => this.asks.get(askId)?.finish(null), this.timeoutMs);
            this.asks.set(askId, {
                clientId,
                browserId,
                recipient,
                deadline,
                finish: (result) => {
                    clearTimeout(timer);
                    this.asks.delete(askId);
                    resolve(result);
                }
            });
        });
        const event: SessionEvent = { event: 'browser.drive', payload: { askId, browserId, action } };
        this.sinks.to(clientId, event);
        const result = await answer;
        if (result === null) {
            return { state: recipient ? null : (holders.get(clientId)?.state ?? null), error: 'The page did not answer in time' };
        }
        return {
            state: result.state ?? (recipient ? null : (holders.get(clientId)?.state ?? null)),
            ...(result.image === undefined ? {} : { image: Buffer.from(result.image, 'base64') }),
            ...(result.text === undefined ? {} : { text: result.text }),
            ...(result.pageErrors === undefined ? {} : { pageErrors: result.pageErrors }),
            ...(result.error === undefined ? {} : { error: result.error })
        };
    }

    settle(clientId: string, result: BrowserDriveResult, current: (recipient: BrowserControlRecipient) => boolean): void {
        const ask = this.asks.get(result.askId);
        if (
            !ask ||
            ask.clientId !== clientId ||
            Date.now() >= ask.deadline ||
            (result.state !== undefined && result.state.browserId !== ask.browserId) ||
            (ask.recipient && !current(ask.recipient))
        ) {
            return;
        }
        ask.finish(result);
    }
}
