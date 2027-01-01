import { randomUUID } from 'node:crypto';
import type { DatabaseConnection } from '@ruimte/contracts';
import { bestEffort } from '../best-effort.ts';
import { ClientSinks } from '../client-sinks.ts';
import { realOrSelf } from '../disk/real-path.ts';
import type { SessionSink } from '../wire.ts';
import { connectionTarget } from './connection-target.ts';
import type { DatabaseWrite } from './database-writes.ts';

const AGENT_OWNER = /^agent:(.+):[^:]+$/;

/* The owner of one call of an agent, which says whose call it was. */
export function agentOwner(caller: string): string {
    return `agent:${caller}:${randomUUID()}`;
}

interface DatabaseChangesOptions {
    projects: { heldProjects(): string[]; holdersOf(projectId: string): string[] };
    connections: { connectionsOf(projectId: string): Promise<DatabaseConnection[]> };
}

async function targetOf(config: DatabaseConnection['config']): Promise<string> {
    return connectionTarget(config.engine === 'sqlite' ? { ...config, path: await realOrSelf(config.path) } : config);
}

/*
 * Tells the clients of a project that somebody wrote to one of its databases. A write belongs to every
 * connection that leads to the same server or file, so an agent's own copy of a file in its worktree
 * belongs to none.
 */
export class DatabaseChanges {
    private readonly options: DatabaseChangesOptions;
    private readonly sinks = new ClientSinks();

    constructor(options: DatabaseChangesOptions) {
        this.options = options;
    }

    subscribe(clientId: string, sink: SessionSink): () => void {
        return this.sinks.subscribe(clientId, sink);
    }

    /* `writes` come from one session. */
    async announce(writes: readonly DatabaseWrite[], owner: string): Promise<void> {
        const [first] = writes;

        if (first === undefined) {
            return;
        }

        const target = await targetOf(first.config);
        const agent = owner.match(AGENT_OWNER)?.[1];

        await Promise.all(
            this.options.projects.heldProjects().map((projectId) =>
                bestEffort(
                    'database.changed',
                    this.connectionsTo(projectId, target).then((ids) => ids.forEach((id) => this.send(projectId, id, writes, owner, agent)))
                )
            )
        );
    }

    private async connectionsTo(projectId: string, target: string): Promise<string[]> {
        const connections = await this.options.connections.connectionsOf(projectId);
        const targets = await Promise.all(connections.map((connection) => targetOf(connection.config)));

        return connections.filter((_, index) => targets[index] === target).map((connection) => connection.id);
    }

    private send(projectId: string, connectionId: string, writes: readonly DatabaseWrite[], owner: string, agent: string | undefined): void {
        for (const holder of this.options.projects.holdersOf(projectId)) {
            for (const { config: _config, ...write } of writes) {
                const payload = { projectId, connectionId, ...write, ...(agent === undefined ? {} : { agent }), own: holder === owner };
                this.sinks.to(holder, { event: 'database.changed', payload });
            }
        }
    }
}
