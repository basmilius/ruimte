import type { ChatRequestSummary } from '@ruimte/contracts';
import { chatWaitsPrompt, requestLines, VoiceWaitWatch, WAITING_COMMENTARY, type VoiceChatPlace, type VoiceCompletionDelivery } from '@ruimte/voice';
import type { VoiceChatEvent, VoiceFollowChats } from './voice-follower.ts';

interface VoiceWaitsDeps {
    chats: VoiceFollowChats;
    delivery: Pick<VoiceCompletionDelivery, 'report'>;
    /* Null for a chat no person sees in a project, which is not told: a helper's requests show with its parent. */
    placeOf(chatId: string): Promise<VoiceChatPlace | null>;
    /* A chat the session set to work is told by its follower. */
    follows(chatId: string): boolean;
}

/*
 * Tells a session of every chat of the machine that starts to wait on the person, in whatever project.
 * What already waits when the session starts is context, not news. It only notes and answers nothing.
 */
export class VoiceWaits {
    readonly #deps: VoiceWaitsDeps;
    readonly #watch = new VoiceWaitWatch();
    #unsubscribe: (() => void) | null;

    constructor(deps: VoiceWaitsDeps) {
        this.#deps = deps;
        for (const { chatId, requests } of deps.chats.waiting()) {
            this.#watch.observe(chatId, requests);
        }
        this.#unsubscribe = deps.chats.observe((event) => this.#heard(event));
    }

    stop(): void {
        this.#unsubscribe?.();
        this.#unsubscribe = null;
    }

    /* The chats that wait now, a line each, for the context of the session. */
    async lines(): Promise<string[]> {
        const lines = await Promise.all(
            this.#deps.chats.waiting().map(async ({ chatId, requests }) => {
                const place = await this.#placeOf(chatId);
                return place === null ? [] : [`${place.chat} in project ${place.project} (${requestLines(requests).join('; ')})`];
            })
        );
        return lines.flat();
    }

    #heard(event: VoiceChatEvent): void {
        if (event.event !== 'chat.event') {
            return;
        }
        const { chatId, event: change } = event.payload as { chatId?: unknown; event?: { type?: unknown } };
        if (typeof chatId !== 'string' || change?.type === 'delta') {
            return;
        }
        const fresh = this.#watch.observe(chatId, this.#deps.chats.thread(chatId)?.info.requests);
        if (fresh.length > 0 && !this.#deps.follows(chatId)) {
            void this.#tell(chatId, fresh);
        }
    }

    async #tell(chatId: string, requests: readonly ChatRequestSummary[]): Promise<void> {
        const place = await this.#placeOf(chatId);
        if (place !== null && this.#unsubscribe !== null) {
            this.#deps.delivery.report(`${chatId}:request-${requests[0]!.requestId}`, chatId, chatWaitsPrompt(place, requests), WAITING_COMMENTARY);
        }
    }

    /* A project that cannot be read now leaves its chat untold; the app shows the request either way. */
    async #placeOf(chatId: string): Promise<VoiceChatPlace | null> {
        try {
            return await this.#deps.placeOf(chatId);
        } catch {
            return null;
        }
    }
}
