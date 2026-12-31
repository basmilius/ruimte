import type { NoticeStore } from '@adecore/agents/coordination';
import type { WakeHandOver } from '../chat/continue-on.ts';
import type { OutboxStore, OutboxWork } from './outbox.ts';

interface WakeHandOverDeps {
    outbox: Pick<OutboxStore, 'list' | 'remove'>;
    notices: Pick<NoticeStore, 'waiting' | 'put' | 'remove'>;
    enqueue(projectId: string, target: string, work: OutboxWork): Promise<void>;
}

export function wakeHandOver(deps: WakeHandOverDeps): WakeHandOver {
    return {
        lostWork: (chatId) =>
            deps.outbox.list().flatMap((entry) => (entry.kind === 'deliver-lost-work' && entry.target === chatId ? [entry.payload.noteId] : [])),
        passMessages: async (fromId, toId) => {
            const waiting = deps.notices.waiting(fromId);

            // Without the marks of the chat they were left for, so the fork's thread shows each of them too.
            for (const { projectId, from, fromTitle, text } of waiting) {
                await deps.notices.put({ projectId, targetId: toId, from, fromTitle, text });
            }

            if (waiting.length > 0) {
                await deps.notices.remove(fromId, waiting);
            }
        },
        passWakes: async (fromId, toId) => {
            for (const entry of deps.outbox.list().filter(({ target }) => target === fromId)) {
                if (entry.kind === 'deliver-answer') {
                    await deps.enqueue(entry.projectId, toId, { kind: entry.kind, payload: entry.payload });
                }

                if (entry.kind === 'deliver-answer' || entry.kind === 'deliver-lost-work' || entry.kind === 'deliver-message') {
                    await deps.outbox.remove(entry.id);
                }
            }
        }
    };
}
