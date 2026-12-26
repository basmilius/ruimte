import { AgentTimeoutError, ChatError, ResumeFailedError, type BackendEvent, type BackendLaunch, type ChatErrorCode } from '@adecore/agents/chat';
import type { AgentKind } from '@ruimte/contracts';

/*
 * What the daemon and its process host say about the agent CLI of a chat. The host runs the backend,
 * which speaks the CLI's protocol, so a turn goes on while no daemon is there; the daemon keeps the
 * thread. `key` names one backend: a chat gets a new one with every process it starts.
 */

/* The launch without what only a function can answer, which the host asks for instead (`chat.ask`). */
type PlainLaunch = Omit<BackendLaunch, 'now' | 'clock' | 'owesWake' | 'spawn' | 'saveGeneratedImage'>;

export interface HostedLaunch {
    kind: AgentKind;
    /* The version the daemon last found of the CLI. */
    version: string | null;
    asksWake: boolean;
    launch: PlainLaunch;
}

/* The calls of a backend a daemon may make on it. */
export const CHAT_METHODS = [
    'start',
    'sendTurn',
    'steerTurn',
    'compact',
    'interrupt',
    'respondApproval',
    'respondQuestion',
    'goal',
    'stopTask',
    'stopSubagents',
    'backgroundOutput',
    'reconfigure',
    'declineRequest',
    'dismissRequest',
    'setTitle',
    'listSkills',
    'listThreadItems',
    'stop',
    'dispose'
] as const;

export type ChatMethod = (typeof CHAT_METHODS)[number];

export interface SentError {
    name: string;
    message: string;
    code?: string;
    /* What the CLI said, for a session it did not take up. */
    cause?: SentError;
}

/* A backend an earlier daemon left. */
export interface HeldChat {
    key: string;
    /* What that daemon left with it, for the next one. */
    left: unknown;
    running: boolean;
    pid: number | null;
    methods: string[];
    acknowledgesTurns: boolean;
    /* The requests its CLI waits on. */
    requests: string[];
}

export type ChatRequest =
    | { type: 'chat.make'; key: string; launch: HostedLaunch }
    /* `version` is that of the CLI on this machine now, which may be newer than the one that runs. */
    | { type: 'chat.call'; key: string; call: number; method: ChatMethod; args: unknown[]; version: string | null }
    /* The answer to a `chat.ask`. */
    | { type: 'chat.told'; key: string; ask: number; value?: unknown; error?: SentError }
    /* The events up to here are in the thread. */
    | { type: 'chat.heard'; key: string; seq: number }
    /* The daemon goes and another one comes; what the CLI says from here on waits for it. */
    | { type: 'chat.leave'; key: string; seq: number; left: unknown }
    /* Takes a chat an earlier daemon left, and hears what it missed. */
    | { type: 'chat.take'; key: string }
    | { type: 'chat.drop'; key: string };

export type ChatMessage =
    | { type: 'chat.answer'; key: string; call: number; value?: unknown; error?: SentError }
    | { type: 'chat.event'; key: string; seq: number; event: BackendEvent }
    | { type: 'chat.state'; key: string; running: boolean; pid: number | null }
    | { type: 'chat.ask'; key: string; ask: number; method: 'owesWake' | 'saveGeneratedImage'; args: unknown[] };

export function aboutChat<T extends { type: string }>(message: T): message is Extract<T, { type: `chat.${string}` }> {
    return message.type.startsWith('chat.');
}

export function sentError(error: unknown): SentError {
    if (!(error instanceof Error)) {
        return { name: 'Error', message: String(error) };
    }

    const code = 'code' in error && typeof error.code === 'string' ? error.code : undefined;

    return {
        name: error.name,
        message: error.message,
        ...(code === undefined ? {} : { code }),
        ...(error instanceof ResumeFailedError ? { cause: sentError(error.cause) } : {})
    };
}

/* A chat acts on these kinds of error, so they come back as what they were. */
export function receivedError({ name, message, code, cause }: SentError): Error {
    if (name === 'AgentTimeoutError') {
        return new AgentTimeoutError(message);
    }

    if (name === 'ResumeFailedError' && cause !== undefined) {
        return new ResumeFailedError(receivedError(cause));
    }

    return name === 'ChatError' && code !== undefined ? new ChatError(code as ChatErrorCode, message) : new Error(message);
}
