import { join } from 'node:path';
import { RecordDirectory } from '@adecore/agents';
import type { AgentEvent } from '@adecore/agents/host';
import type { ChatInfo } from '@ruimte/contracts';
import { z } from 'zod';

const AgentSessionsSchema = z.object({
    nodeId: z.string().min(1),
    projectId: z.string().min(1).optional(),
    // The agent that opened it; absent for a chat a person started.
    openedBy: z.string().min(1).optional(),
    title: z.string(),
    forkOf: z.string().min(1).optional(),
    // Every session its CLIs gave it, oldest first: a cleared chat goes on in another one.
    sessions: z.array(z.object({ provider: z.string().min(1), sessionId: z.string().min(1) })),
    createdAt: z.number()
});

export type AgentSessions = z.infer<typeof AgentSessionsSchema>;

/* What the rest of the daemon knows of a chat at the moment one of its sessions is noted. */
interface AboutAgent {
    projectId?: string;
    openedBy?: string;
    title: string;
}

/*
 * The CLI sessions of every chat, kept beside the chats so what an agent used stays findable after its
 * chat was cleaned up. The sessions themselves stay with the CLI, which is where the usage is read.
 */
export class AgentSessionStore {
    private readonly records: RecordDirectory<AgentSessions>;
    private readonly about: (nodeId: string) => AboutAgent;
    private readonly failed: (e: unknown) => void;

    constructor(home: string, about: (nodeId: string) => AboutAgent, failed: (e: unknown) => void) {
        this.records = new RecordDirectory({ dir: join(home, 'agent-sessions'), schema: AgentSessionsSchema, idOf: (record) => record.nodeId });
        this.about = about;
        this.failed = failed;
    }

    load(): Promise<void> {
        return this.records.load();
    }

    get(nodeId: string): AgentSessions | undefined {
        return this.records.get(nodeId);
    }

    all(): AgentSessions[] {
        return this.records.all();
    }

    /* For `chats.observe()`. */
    consume(event: AgentEvent): void {
        if (event.event !== 'chat.event') {
            return;
        }

        const { event: chatEvent } = event.payload;

        if (chatEvent.type === 'info' || chatEvent.type === 'reset') {
            void this.note(chatEvent.info).catch(this.failed);
        }
    }

    /* Writes only for a session it did not know, so a turn costs a look and no write. */
    async note(info: Pick<ChatInfo, 'chatId' | 'provider' | 'agentSessionId' | 'forkOf' | 'hidden' | 'createdAt'>): Promise<void> {
        const { chatId, provider, agentSessionId: sessionId } = info;
        const known = this.records.get(chatId);

        if (sessionId === null || info.hidden === true || known?.sessions.some((session) => session.provider === provider && session.sessionId === sessionId)) {
            return;
        }

        const { projectId, openedBy, title } = this.about(chatId);

        await this.records.write({
            nodeId: chatId,
            ...(projectId === undefined ? {} : { projectId }),
            ...(openedBy === undefined ? {} : { openedBy }),
            title,
            ...(info.forkOf === undefined ? {} : { forkOf: info.forkOf.chatId }),
            sessions: [...(known?.sessions ?? []), { provider, sessionId }],
            createdAt: known?.createdAt ?? info.createdAt
        });
    }

    /* Forgets the chats of a project nobody can ask about any more: gone themselves, and with every agent above them. */
    prune(projectId: string, placed: (nodeId: string) => boolean): Promise<void> {
        const reachable = (record: AgentSessions): boolean => {
            const seen = new Set<string>();

            for (let at: string | undefined = record.nodeId; at !== undefined && !seen.has(at); at = this.records.get(at)?.openedBy) {
                if (placed(at)) {
                    return true;
                }

                seen.add(at);
            }

            return false;
        };

        // Decided before the first one goes, since a record names the agent above the next.
        const gone = new Set(this.records.all().flatMap((record) => (record.projectId === projectId && !reachable(record) ? [record.nodeId] : [])));

        return this.records.prune((record) => gone.has(record.nodeId));
    }
}
