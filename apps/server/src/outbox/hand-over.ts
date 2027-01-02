import type { Notice, NoticeStore } from '@adecore/agents/coordination';
import type { WakeHandOver } from '../chat/continue-on.ts';
import type { OutboxStore, OutboxWork } from './outbox.ts';

interface WakeHandOverDeps {
    outbox: Pick<OutboxStore, 'list' | 'remove'>;
    notices: Pick<NoticeStore, 'waiting' | 'put' | 'remove'>;
    enqueue(projectId: string, target: string, work: OutboxWork): Promise<void>;
    /* Puts the messages that wait for a chat in its thread, for the person. */
    show(chatId: string): Promise<void>;
    hold(chatId: string): () => void;
}

function keyOf({ createdAt, from, text }: Notice): string {
    return JSON.stringify([createdAt, from, text]);
}

export function wakeHandOver(deps: WakeHandOverDeps): WakeHandOver {
    /* Moves the messages that wait for one chat to another and answers which, one that lands meanwhile among them. */
    const moveMessages = async (fromId: string, toId: string): Promise<Notice[]> => {
        const moved = new Map<string, Notice>();

        for (;;) {
            const waiting = deps.notices.waiting(fromId).filter((notice) => !moved.has(keyOf(notice)));

            if (waiting.length === 0) {
                break;
            }

            // Without the marks of the chat they were left for, so the fork's thread shows each of them too.
            for (const notice of waiting) {
                const { projectId, from, fromTitle, text } = notice;
                await deps.notices.put({ projectId, targetId: toId, from, fromTitle, text });
                moved.set(keyOf(notice), notice);
            }
        }

        // Nothing is awaited since the last look, as the store takes out every message of the same millisecond.
        if (moved.size > 0) {
            await deps.notices.remove(fromId, [...moved.values()]);
        }

        return [...moved.values()];
    };

    return {
        hold: (chatId) => deps.hold(chatId),
        lostWork: (chatId) =>
            deps.outbox.list().flatMap((entry) => (entry.kind === 'deliver-lost-work' && entry.target === chatId ? [entry.payload.noteId] : [])),
        passMessages: async (fromId, toId) => {
            await moveMessages(fromId, toId);
        },
        passWakes: async (fromId, toId) => {
            const owed = deps.outbox.list().filter(({ target }) => target === fromId);

            for (const entry of owed) {
                if (entry.kind === 'deliver-answer') {
                    await deps.enqueue(entry.projectId, toId, { kind: entry.kind, payload: entry.payload });
                }

                if (entry.kind === 'deliver-answer' || entry.kind === 'deliver-lost-work') {
                    await deps.outbox.remove(entry.id);
                }
            }

            // The first turn has taken its messages by now, so these need the wake the original was owed.
            for (let late = await moveMessages(fromId, toId); late[0] !== undefined; late = await moveMessages(fromId, toId)) {
                await deps.show(toId);
                await deps.enqueue(late[0].projectId, toId, { kind: 'deliver-message', payload: { from: late[0].from } });
            }

            // Only those owed before: a message that lands after the last look stays with the original, and so does its wake.
            for (const entry of owed) {
                if (entry.kind === 'deliver-message') {
                    await deps.outbox.remove(entry.id);
                }
            }
        }
    };
}
