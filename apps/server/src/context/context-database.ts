import type { ProjectDatabaseTarget } from '@ruimte/contracts';
import type { AgentConnection } from '../database/agent-databases.ts';

/* An identifier as both engines read it: MySQL and SQLite each take backticks, a backtick inside doubled. */
function quoted(name: string): string {
    return `\`${name.replaceAll('`', '``')}\``;
}

function readCommand(view: ProjectDatabaseTarget, connection: string): string {
    const schema = view.schema === '' ? {} : { schema: view.schema };
    if (view.mode === 'structure') {
        return `database_describe ${JSON.stringify({ connection, table: view.table, ...schema })}`;
    }

    const where = view.where === undefined ? '' : ` WHERE ${view.where}`;

    return `database_query ${JSON.stringify({ connection, ...schema, sql: `SELECT * FROM ${quoted(view.table)}${where} LIMIT 50` })}`;
}

function connectionText(id: string, connection: AgentConnection | { unreadable: string } | null): string {
    if (connection === null) {
        return `${id} (not on this machine)`;
    }

    return 'unreadable' in connection ? `${id} (could not be read)` : `${connection.name} (${connection.id}, ${connection.engine}, ${connection.access})`;
}

/*
 * A database view as an agent reads it: which table it shows and how, and the command that reads that
 * table. A connection this machine does not have is said, not refused: the view is one person's tab,
 * and another machine may keep the connection the view was made on. `unreadable` is why the connections
 * could not be listed, so nobody takes that for a connection that is not there.
 */
export function renderDatabaseView(name: string, view: ProjectDatabaseTarget, connection: AgentConnection | { unreadable: string } | null): string {
    const lines = [
        `# Database view ${JSON.stringify(name)}`,
        '',
        `connection: ${connectionText(view.connectionId, connection)}`,
        `schema: ${view.schema === '' ? '-' : view.schema}`,
        `table: ${view.table}`,
        `mode: ${view.mode}`,
        `filter: ${view.where ?? '-'}`,
        ''
    ];
    if (connection === null) {
        lines.push('This machine has no connection under that id, so the table cannot be read here; database_list lists the ones it has.');
    } else if ('unreadable' in connection) {
        lines.push(`The connections of this project could not be read, so the table cannot be read either: ${connection.unreadable}`);
    } else {
        lines.push('Read it with:', '', readCommand(view, connection.id));
    }
    return lines.join('\n');
}
