/*
 * Which clients have which project open. A project is let go of, and closed, when the last hold on
 * it goes: two clients on the same project must not undo each other's watcher, and a person closing
 * a project on a laptop must not end the sessions another client is still looking at.
 *
 * A hold lives as long as the socket does. A client that drops off the network lets go, which only
 * costs the file watcher; the sessions of a project keep running until someone closes it on purpose.
 */
export class ProjectHolds {
    onRelease: ((clientId: string, projectId: string) => void) | null = null;
    private readonly byClient = new Map<string, Set<string>>();

    add(clientId: string, projectId: string): void {
        const held = this.byClient.get(clientId);
        if (held) {
            held.add(projectId);
            return;
        }
        this.byClient.set(clientId, new Set([projectId]));
    }

    /* True when this was the last hold, which is what makes the caller act on the project itself. */
    remove(clientId: string, projectId: string): boolean {
        if (this.byClient.get(clientId)?.delete(projectId)) {
            this.onRelease?.(clientId, projectId);
        }
        return this.holders(projectId) === 0;
    }

    /* The socket went. Answers the projects nobody holds any more, for the caller to let go of. */
    dropClient(clientId: string): string[] {
        const held = this.byClient.get(clientId);
        this.byClient.delete(clientId);
        for (const projectId of held ?? []) {
            this.onRelease?.(clientId, projectId);
        }
        return [...(held ?? [])].filter((projectId) => this.holders(projectId) === 0);
    }

    projectsOf(clientId: string): string[] {
        return [...(this.byClient.get(clientId) ?? [])];
    }

    projects(): string[] {
        return [...new Set([...this.byClient.values()].flatMap((held) => [...held]))];
    }

    has(clientId: string, projectId: string): boolean {
        return this.byClient.get(clientId)?.has(projectId) === true;
    }

    clientsOf(projectId: string): string[] {
        return [...this.byClient].filter(([, held]) => held.has(projectId)).map(([clientId]) => clientId);
    }

    holders(projectId: string): number {
        return this.clientsOf(projectId).length;
    }

    /* Everyone but this client, which is what a confirmation asks before it says anything ends. */
    others(clientId: string, projectId: string): number {
        return this.clientsOf(projectId).filter((candidate) => candidate !== clientId).length;
    }
}
