import type { AgentLineageStore, TaskCoordinator } from '@adecore/agents/coordination';
import type { ChatContinueOnPayload, ChatContinueOnResult, ChatForkPayload, ChatForkResult, ChatTurnLimit, RuntimeMode } from '@ruimte/contracts';
import type { ChatManager } from './chat-manager.ts';
import { ChatError } from './errors.ts';
import type { ForkOpener } from './fork.ts';

/*
 * Hands on what a chat gave to other agents: its tasks that are open or whose result it did not take in, the agents
 * it opened, and what those owe it. Nothing an agent works on is touched, only whom it belongs to.
 */
export interface GivenWork {
    /* The results that opened the turn a limit cut off, for the fork's first turn; null when that turn had none. */
    unread(chatId: string, turnId: string): { taskIds: string[]; text: string } | null;
    /* Once the fork's first turn runs, so no result opens a turn before it. `unread` names the tasks told there. */
    pass(fromId: string, toId: string, unread: readonly string[]): Promise<void>;
}

/*
 * Passes on what waits to wake a chat whose work a fork takes over. A chat that is owed a resume turns every wake
 * away until its reset, so once that resume lapses they would all open a turn on the account that hit its limit.
 */
export interface WakeHandOver {
    /* Lets nothing that is owed to the chat open a turn there until the answer is called. */
    hold(chatId: string): () => void;
    /* The notes in the chat's thread about work a restart took, which its agent has not heard yet. */
    lostWork(chatId: string): string[];
    /* Before the fork's first turn, which then hears them. */
    passMessages(fromId: string, toId: string): Promise<void>;
    /* Once the fork's first turn runs, which the answers wait for, and so do the messages that came in since `passMessages`. */
    passWakes(fromId: string, toId: string): Promise<void>;
}

interface ContinueOnDeps {
    chats: ChatManager;
    tasks: Pick<TaskCoordinator, 'handOver'>;
    wakes: WakeHandOver;
    given: GivenWork;
    lineage: Pick<AgentLineageStore, 'startedBy' | 'peerOf' | 'depthOf' | 'ceilingOf'>;
    fork(payload: ChatForkPayload, opener: ForkOpener | undefined): Promise<ChatForkResult>;
}

/*
 * Goes on after a turn that stopped on a limit under another account, only because a person asked.
 * An account that reads the chat's transcripts takes the chat over in place; any other gets a fork
 * cut after the limited turn, which takes over the chat's place, its opener, its open task, its queue,
 * the tasks it gave and what waits to wake it. The original's resume at the reset lapses either way.
 */
export async function continueOn(deps: ContinueOnDeps, payload: ChatContinueOnPayload): Promise<ChatContinueOnResult> {
    if (deps.chats.core.isRelocating(payload.chatId)) {
        throw new ChatError('chat-busy', 'The chat is moving to a project. Switch accounts when that is done');
    }
    const release = deps.wakes.hold(payload.chatId);
    try {
        return await goOn(deps, payload);
    } finally {
        release();
    }
}

async function goOn(deps: ContinueOnDeps, payload: ChatContinueOnPayload): Promise<ChatContinueOnResult> {
    const { turnId, limit, inPlace } = await deps.chats.limitedTurnFor(payload.chatId, payload.account);
    if (inPlace) {
        deps.chats.continueInPlace(payload.chatId, payload.account);
        return { chatId: payload.chatId };
    }
    const opener = openerOf(deps.lineage, payload.chatId, deps.chats.core.require(payload.chatId).info.runtimeMode);
    const fork = await deps.fork({ chatId: payload.chatId, turnId, account: payload.account }, opener);
    const forkId = fork.info.chatId;
    await deps.wakes.passMessages(payload.chatId, forkId);
    const task = await deps.tasks.handOver(payload.chatId, forkId);
    const unread = deps.given.unread(payload.chatId, turnId);
    await deps.chats.continueInFork(payload.chatId, forkId, {
        limit,
        taskIds: [...(task === null ? [] : [task.id]), ...(unread?.taskIds ?? [])],
        results: unread?.text ?? null,
        lostWork: deps.wakes.lostWork(payload.chatId)
    });
    await deps.given.pass(payload.chatId, forkId, unread?.taskIds ?? []);
    await deps.wakes.passWakes(payload.chatId, forkId);
    // Last, since the resume the original is owed is what keeps those wakes from opening a turn there.
    deps.chats.continuedInFork(payload.chatId, fork.info.account);
    return { chatId: forkId, fork };
}

/*
 * The agent that opened the chat here, so the fork is its child with the chat's depth and ceiling; none for a chat
 * a person opened, or one an agent on another machine opened. Taking over is no new start, so it counts nothing.
 */
function openerOf(lineage: ContinueOnDeps['lineage'], chatId: string, mode: RuntimeMode): ForkOpener | undefined {
    const id = lineage.startedBy(chatId);
    if (id === null || lineage.peerOf(chatId) !== null) {
        return undefined;
    }
    return { id, depth: lineage.depthOf(chatId), ceiling: lineage.ceilingOf(chatId) ?? mode, recount: () => {} };
}

/*
 * The turn that takes a limited one up under another account a person picked: in the chat itself, or
 * in the fork that got its conversation handed over, whose own note already says where it came from.
 */
export function continueOnWake(
    kind: ChatTurnLimit['kind'],
    account: string,
    forked: boolean,
    results: string | null = null
): { text: string; label: string; note?: string } {
    const reason = kind === 'usage' ? 'stopped on a usage limit' : 'stopped because the model was overloaded';
    const label = `Continued on ${account}`;
    if (forked) {
        const going = `The last turn of the conversation you took over ${reason}. Continue where it left off.`;

        return { text: results === null ? going : `${going} These results opened that turn.\n\n${results}`, label };
    }
    return {
        text: `Your previous turn ${reason}. You now run under another account; continue where you left off.`,
        label,
        note: `Continued under the account '${account}' after the previous turn ${reason}`
    };
}

export function continuedInForkNote(account: string): string {
    return `Continued under the account '${account}' in a fork`;
}
