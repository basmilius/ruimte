import { createDatabaseClient, type DatabaseClient } from '@adecore/database';
import type { DatabaseResponse } from '@adecore/database/protocol';
import { perform } from '@/action-port/perform';
import { announceChange } from '@/database/changes';
import { databaseConnections, useDatabaseConnections } from '@/database/connections';
import { snapshotTrigger } from '@/database/snapshot-triggers';
import { ensureSqlBindings, sqlBindings } from '@/database/sql-bindings';
import { endpointKey } from '@/state/keys';
import { defaultProjectStore } from '@/state/project';
import { fireAndForget } from '@/transport-api/transport';
import { useWindow, windowWorkspace } from '@/workspace/window';

let current: { key: string; client: DatabaseClient; stop(): void } | null = null;
let following = false;

/* The machine and the project of the window, which is whose client there is. */
function windowKey(): string | null {
    const workspace = windowWorkspace();
    const project = defaultProjectStore.getState().current;
    return workspace === null || project === null ? null : endpointKey(workspace.connection.endpointId, project.projectId);
}

function letGo(): void {
    if (current !== null) {
        current.stop();
        void current.client.dispose();
        current = null;
    }
}

/* A workspace that goes, or moves to another project, takes its client with it, and the sessions it holds on the machine. */
function follow(): void {
    if (current !== null && windowKey() !== current.key) {
        letGo();
    }
}

/*
 * One client per workspace, shared by every database surface so they use one session on the machine. Every
 * request goes as a person's action. Reading a connection's tree and a statement that changes a schema both
 * have the machine take its schema snapshots again.
 */
export function databaseClientFor(key: string): DatabaseClient {
    if (current?.key === key) {
        return current.client;
    }
    letGo();
    ensureSqlBindings();
    const observe = snapshotTrigger(
        () => databaseConnections.list(useDatabaseConnections.getState()),
        (connectionId) => sqlBindings.refresh(connectionId)
    );
    const client = createDatabaseClient(async (request) => {
        const response = (await perform('database.request', { request })).response as DatabaseResponse;
        observe({ request, response });
        return response;
    });
    // A statement that changed a schema leaves the snapshot the language servers read behind; a machine that cannot take one again says nothing.
    client.onSchemaChange((change) => {
        void fireAndForget('sqlBindings.refresh', sqlBindings.refresh(change.connectionId, change.schema));
    });
    const workspace = windowWorkspace();
    const stop = workspace?.connection.transport.on('database.changed', (change) => {
        if (endpointKey(workspace.connection.endpointId, change.projectId) === key) {
            announceChange(client, change);
        }
    });
    current = { key, client, stop: () => stop?.() };
    if (!following) {
        following = true;
        useWindow.subscribe(follow);
        defaultProjectStore.subscribe(follow);
    }
    return client;
}
