import type { ChatRequestSummary, FromMachine } from '@ruimte/contracts';

type Requests = readonly FromMachine<ChatRequestSummary>[] | undefined;

/*
 * What a chat Voice did not set to work waits on. An approval goes by its tool and the agent's own
 * description; the command itself goes to the model only once the person asks about it or decides on it.
 */
export function requestLines(requests: Requests): string[] {
    return (requests ?? []).flatMap((request) => {
        if (request.approval !== undefined) {
            const { toolName, description } = request.approval;
            return [`approval for ${toolName}${description ? `: ${description}` : ''}`];
        }
        return request.question?.questions.map((question) => `question: ${question.question}`) ?? [];
    });
}

/* Which requests of which chat a session already knows, so each is told once and never again after a restart of its chat. */
export class VoiceWaitWatch {
    readonly #known = new Map<string, ReadonlySet<string>>();

    /* The requests that are new since the last look; the ones that went are forgotten with it. */
    observe<Request extends Pick<ChatRequestSummary, 'requestId'>>(key: string, requests: readonly Request[] | undefined): Request[] {
        const known = this.#known.get(key);
        const open = requests ?? [];
        if (open.length === 0) {
            this.#known.delete(key);
            return [];
        }
        this.#known.set(key, new Set(open.map((request) => request.requestId)));
        return open.filter((request) => known?.has(request.requestId) !== true);
    }
}

export interface VoiceChatPlace {
    chat: string;
    project: string;
}

export function chatWaitsPrompt(place: VoiceChatPlace, requests: Requests): string {
    return `Ruimte status event. The AI Chat “${place.chat}” in project ${place.project} waits for the user. It waits on:\n${requestLines(requests).join('\n')}\nEnd of quoted request.`;
}

// Speech right after the question may still be the words that asked for the action.
const ANSWER_AFTER_MS = 1_000;

/*
 * Whether a person said something since Voice asked. The model alone never allows a call: text of a chat
 * could tell it to, and only a person at the microphone decides.
 */
export function spokeSince(askedAt: number, spokenAt: number | null): boolean {
    return spokenAt !== null && spokenAt - askedAt >= ANSWER_AFTER_MS;
}

/* The question stays open, so the answer that comes next still counts for it. */
export const NOT_SPOKEN =
    'The user has not answered this question yet, and what they said before it does not count. Read them the request, ask it and stop calling tools until they answer. Then confirm with this same confirmation token; do not request the action again.';
