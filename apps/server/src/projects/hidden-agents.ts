import { join } from 'node:path';
import { RecordDirectory } from '@adecore/agents';
import { ProjectNodeSchema, type OpenedAgent } from '@ruimte/contracts';
import { z } from 'zod';
import { ClientSinks } from '../client-sinks.ts';
import { openerOf } from '../opener.ts';

export const HiddenAgentSchema = z.object({
    projectId: z.string().min(1),
    openedBy: z.string().min(1),
    node: ProjectNodeSchema.extend({ kind: z.enum(['chat', 'terminal']) }),
    // The design folder of an agent started with `design`, relative to the project folder.
    design: z.string().min(1).optional()
});

export type HiddenAgent = z.infer<typeof HiddenAgentSchema>;

/* What clients hear of an agent, or null for one no node opened, such as the run of a routine. */
function openedAgentOf({ projectId, openedBy, node }: HiddenAgent): OpenedAgent | null {
    return openerOf(openedBy).kind === 'node' ? { projectId, nodeId: node.id, openedBy } : null;
}

// Hidden sessions belong to their parent chat, so they never enter a project's views or shared file.
export class HiddenAgentStore {
    private readonly records: RecordDirectory<HiddenAgent>;
    private readonly sinks = new ClientSinks();
    private loading: Promise<void> | null = null;
    onChange: ((projectId: string) => void) | null = null;

    constructor(home: string) {
        this.records = new RecordDirectory({ dir: join(home, 'hidden-agents'), schema: HiddenAgentSchema, idOf: (agent) => agent.node.id });
    }

    load(): Promise<void> {
        this.loading ??= this.records.load();
        return this.loading;
    }

    subscribe(clientId: string, sink: Parameters<ClientSinks['subscribe']>[1]): () => void {
        return this.sinks.subscribe(clientId, sink);
    }

    get(id: string): HiddenAgent | undefined {
        return this.records.get(id);
    }

    all(): HiddenAgent[] {
        return this.records.all();
    }

    inProject(projectId: string): HiddenAgent[] {
        return this.records.all().filter((agent) => agent.projectId === projectId);
    }

    /* The agents of a project as clients hear of them. */
    openedIn(projectId: string): OpenedAgent[] {
        return this.inProject(projectId).flatMap((agent) => openedAgentOf(agent) ?? []);
    }

    /* The agents of a project that `openerId` opened and the ones those opened in turn, nearest first. */
    openedUnder(projectId: string, openerId: string): HiddenAgent[] {
        const agents = this.inProject(projectId);
        const openers = new Set([openerId]);

        // A set hands out what is added while it is walked, so this goes down the whole tree and ends on a loop.
        for (const opener of openers) {
            for (const agent of agents) {
                if (agent.openedBy === opener) {
                    openers.add(agent.node.id);
                }
            }
        }

        openers.delete(openerId);

        return [...openers].map((id) => this.records.get(id)!);
    }

    /* The design folders of the project's hidden design agents, relative to the project folder. */
    designFolders(projectId: string): Array<{ id: string; folder: string }> {
        return this.inProject(projectId).flatMap((agent) => (agent.design === undefined ? [] : [{ id: agent.node.id, folder: agent.design }]));
    }

    async put(agent: HiddenAgent): Promise<void> {
        await this.records.write(agent);
        this.onChange?.(agent.projectId);
        this.tell([agent]);
    }

    private tell(agents: readonly HiddenAgent[]): void {
        for (const agent of agents.flatMap((entry) => openedAgentOf(entry) ?? [])) {
            this.sinks.emit({ event: 'agent.opened', payload: { agent } });
        }
    }

    /*
     * Writes agents down in the project they moved to. Memory takes all of them before the first file is
     * written, so no project is told of a set with only some of them.
     */
    async rehome(agents: readonly HiddenAgent[]): Promise<void> {
        const projectIds = new Set(agents.flatMap((agent) => [agent.projectId, this.records.get(agent.node.id)?.projectId ?? agent.projectId]));
        await Promise.all(agents.map((agent) => this.records.write(agent)));
        for (const projectId of projectIds) {
            this.onChange?.(projectId);
        }

        this.tell(agents);
    }

    /* Forgets these agents, and tells each project they were in that it places them no more. */
    async remove(ids: ReadonlySet<string>): Promise<void> {
        const projectIds = new Set(this.records.all().flatMap((agent) => (ids.has(agent.node.id) ? [agent.projectId] : [])));
        await this.records.prune((agent) => ids.has(agent.node.id));
        for (const projectId of projectIds) {
            this.onChange?.(projectId);
        }
    }

    /* A routine's run chats stay without a place of their own, and outlive their routine. */
    async pruneOrphans(projectId: string, placed: ReadonlySet<string>): Promise<void> {
        const agents = this.inProject(projectId);
        const kept = new Set([...placed, ...agents.flatMap((agent) => (openerOf(agent.openedBy).kind === 'routine' ? [agent.openedBy] : []))]);
        let added = true;
        while (added) {
            added = false;
            for (const agent of agents) {
                if (kept.has(agent.openedBy) && !kept.has(agent.node.id)) {
                    kept.add(agent.node.id);
                    added = true;
                }
            }
        }
        await this.records.prune((agent) => agent.projectId === projectId && !kept.has(agent.node.id));
        this.onChange?.(projectId);
    }
}
