import type { ChatCore } from '@adecore/agents/chat';
import { chatNoticeTargets, showNotices, steerNotices, type NoticeChat, type NoticeStore } from '@adecore/agents/coordination';
import type { MessageHost } from '../agent-calls/host.ts';
import { deliverNotice, MESSAGE_WORDS, messageWords } from '../context/notices.ts';
import { errorText } from '../error-text.ts';
import type { OutboxWork } from '../outbox/outbox.ts';
import type { ProjectStore } from '../projects/project-store.ts';
import type { PushService } from '../push/service.ts';
import type { SessionManager } from '../sessions/manager.ts';

interface AgentMessageDeps {
    notices: NoticeStore;
    sessions: Pick<SessionManager, 'get'>;
    chats: ChatCore;
    projects: Pick<ProjectStore, 'index'>;
    enqueue(projectId: string, nodeId: string, work: OutboxWork): Promise<void>;
    push(): Pick<PushService, 'notify'>;
    /* The node whose open task this chat works on; its messages correct that task. */
    giverOf(chatId: string): string | null;
    /* The person's "Send to a working agent right away", which holds for a message of an agent as well. */
    steerMessages(): boolean;
}

/*
 * The turn messages that landed during a turn are owed once it ends. Only after a turn that finished:
 * a person's Stop or an error is no moment to start another on its own. Never rejects: the end of a turn
 * does not wait for it, and an outbox write that fails (a full disk) must not end the daemon.
 */
export async function wakeForWaitingMessages(
    notices: Pick<NoticeStore, 'waiting'>,
    chatId: string,
    state: 'done' | 'aborted' | 'error',
    projectId: string | null,
    enqueue: (projectId: string, work: OutboxWork) => Promise<void>
): Promise<void> {
    // Whether messages may still open a turn there is the handler's to judge, against the chat's own thread.
    if (state !== 'done' || projectId === null || notices.waiting(chatId).length === 0) {
        return;
    }

    try {
        await enqueue(projectId, { kind: 'deliver-message', payload: { from: chatId } });
    } catch (e) {
        console.error(`Waking chat ${chatId} for the messages that waited failed:`, errorText(e));
    }
}

/* Where a message a person has not seen goes: the thread of the chat left under that node id. */
export function showWaitingMessages(notices: Pick<NoticeStore, 'show'>, chats: Pick<ChatCore, 'hasStored' | 'addNote'>, chatId: string): Promise<void> {
    const thread: NoticeChat = {
        has: (id) => chats.hasStored(id),
        note: (id, text, message) => chats.addNote(id, 'info', text, message)
    };

    return showNotices(notices, thread, MESSAGE_WORDS, chatId);
}

/* What `notify` and `alert` reach: another node's agent, and the person's devices. */
export function agentMessages(deps: AgentMessageDeps): MessageHost {
    const { notices, sessions, chats, projects } = deps;
    const words = messageWords(deps.giverOf);
    return {
        alert: (nodeId, text) => {
            const place = projects.index.locate(nodeId);
            if (!place) {
                throw new Error('The notifying session is no longer in a project');
            }
            deps.push().notify(chats.get(nodeId) ? 'chat' : 'terminal', nodeId, projects.index.titleFor(nodeId) ?? 'Agent', text, {
                projectId: place.projectId,
                viewId: place.canvasId ?? nodeId
            });
        },
        notify: async (notice) => {
            const correction = deps.giverOf(notice.targetId) === notice.from;
            const delivery = await deliverNotice(
                notices,
                {
                    /* An exited session still lists its last screen, but nobody is reading it; its
                       message waits for the shell that takes the id over. */
                    terminal: (id) => {
                        const session = sessions.get(id);
                        return session && !session.exited ? { agent: session.agent, notice: (text: string) => session.notice(text) } : null;
                    },
                    ...chatNoticeTargets(chats)
                },
                notice,
                correction
            );
            /* A chat shows it to a person the moment it lands. Never in the way of the answer to the
               sender: the message is in the queue by now, so the model hears it whatever a thread does. */
            await showWaitingMessages(notices, chats, notice.targetId).catch((e) =>
                console.error(`Showing a message in chat ${notice.targetId} failed:`, errorText(e))
            );
            /* After the line in the thread, so a person sees the message itself above the turn it opens. */
            if (delivery.wake) {
                await deps.enqueue(notice.projectId, notice.targetId, { kind: 'deliver-message', payload: { from: notice.from } });
            }
            const steerAll = deps.steerMessages();

            if (delivery.inTurn === true && (steerAll || correction)) {
                /* With the switch off only the correction joins: heard after the turn, the work it corrects is already done. */
                const queue = steerAll
                    ? notices
                    : {
                          waiting: (id: string) => notices.waiting(id).filter((waiting) => waiting.from === notice.from),
                          remove: (id: string, heard: Parameters<NoticeStore['remove']>[1]) => notices.remove(id, heard)
                      };

                // Not awaited: a CLI takes a steer only between tool calls, and the sender goes on meanwhile.
                void steerNotices(queue, { steer: (id, steer) => chats.steerMessages(id, steer) }, words, notice.targetId).catch((e) =>
                    console.error(`Steering a message into chat ${notice.targetId} failed:`, errorText(e))
                );
            }
            return delivery;
        }
    };
}
