import type { ExtensionDatabaseValue } from '@ruimte/contracts';
import { callMachine, type ProjectCallHost, type WindowCalls } from '@/extensions/host/project/calls';
import { callScope, currentProjectId } from '@/extensions/host/project/scope';
import { extensionRequest } from '@/extensions/machine-request';
import { machineAnswers } from '@/transport/features';

export function databaseCalls({ id }: ProjectCallHost): WindowCalls<'database'> {
    return {
        'database.connections': async () => {
            const { link } = callScope();
            const projectId = currentProjectId();

            if (machineAnswers(link.connection, 'extension.projectCall')) {
                return (await callMachine(id, 'database.connections', [])) as { id: string; name: string }[];
            }

            // A machine from before that lists every connection of the person, so those off for agents are left out here.
            const [{ connections }, { access }] = await Promise.all([
                link.request('database.connections', { projectId }),
                link.request('database.agentAccess', { projectId })
            ]);

            return connections.flatMap(({ id: connectionId, name }) => (access[connectionId] === 'off' ? [] : [{ id: connectionId, name }]));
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
