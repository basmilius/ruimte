import type { ExtensionDatabaseValue } from '@ruimte/contracts';
import type { ProjectCallHost, WindowCalls } from '@/extensions/host/project/calls';
import { callScope, currentProjectId } from '@/extensions/host/project/scope';
import { extensionRequest } from '@/extensions/machine-request';

export function databaseCalls({ id }: ProjectCallHost): WindowCalls<'database'> {
    return {
        'database.connections': async () => {
            // Asked of the machine, since the window reads its own list only once something that shows it opened.
            const { connections } = await callScope().link.request('database.connections', { projectId: currentProjectId() });

            return connections.map(({ id: connectionId, name }) => ({ id: connectionId, name }));
        },
        'database.query': async (connection, sql) => {
            const { columns, rows, hasMore } = await extensionRequest(callScope().link, 'extension.databaseQuery', {
                id,
                projectId: currentProjectId(),
                connection: connection.id,
                sql
            });

            // The machine sends the cells as its databases read them; the wire only leaves them open for a newer kind.
            return { columns, rows: rows as ExtensionDatabaseValue[][], hasMore };
        }
    };
}
