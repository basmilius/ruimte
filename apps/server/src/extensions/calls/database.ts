import { folderOf, type ProjectCallHandlers } from './call.ts';

export const databaseCalls: ProjectCallHandlers<'database'> = {
    'database.connections': (context) => context.machine.databases().connections({ projectId: context.projectId, folder: folderOf(context) }),
    'database.query': (context, connection, sql) => {
        folderOf(context);

        return context.machine.databases().query(context.projectId, connection.id, sql);
    }
};
