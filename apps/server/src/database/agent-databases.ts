import { createHash } from 'node:crypto';
import { CodedError } from '@adecore/agents';
import { field } from '@adecore/agents/context';
import type { DatabaseError, RowsResult, SchemaInfo, StatementResult, TableInfo, TableStructure } from '@adecore/database/protocol';
import { isWithin } from '@adecore/utils/path';
import { startDatabaseOf, type DatabaseAgentAccess, type DatabaseConnection } from '@ruimte/contracts';
import { ClientSinks } from '../client-sinks.ts';
import { realOrNull, realOrSelf } from '../disk/real-path.ts';
import { errorText } from '../error-text.ts';
import { counterpartOf, type WorktreePlace } from '../git/worktree-place.ts';
import type { SessionEvent, SessionSink } from '../wire.ts';
import type { DatabaseAccessStore } from './agent-access.ts';
import type { DatabasePasswords } from './agent-passwords.ts';
import { connectionTarget } from './connection-target.ts';
import { agentOwner } from './database-changes.ts';
import { inOwnedSession, type DatabaseCalls, type SessionCall } from './owned-session.ts';

/* How long one tool may keep its session; past it the call is canceled and its session closed. */
const AGENT_DATABASE_LIMIT_MS = 120_000;

/* The longest text or binary value a row prints whole; a longer one prints its start and its length. */
const AGENT_CELL_LIMIT = 256;

const EXECUTE_ROW_LIMIT = 100;

class DatabaseAgentError extends CodedError {}

export interface DatabasePlace {
    projectId: string;
    folder: string;
    /* The worktree the caller works in, whose copy of a SQLite file goes before the one in the project folder. */
    worktree?: WorktreePlace | null;
}

/* Which file a call opened, told only to a caller in a worktree, since the project folder may hold another one of the same name. */
export interface DatabaseFile {
    path: string;
    place: 'worktree' | 'project';
}

/* What the agent that wrote a reply could read of one connection; `target` is a fingerprint, since UI access is kept with the chat. */
interface UiDatabaseGrant {
    id: string;
    target: string;
    access: DatabaseAgentAccess;
    /* Whether this machine held a password for it at that moment; absent in access kept before this was noted. */
    password?: boolean;
}

/* A connection as an agent sees it: never with a password. */
export interface AgentConnection {
    id: string;
    name: string;
    engine: string;
    /* Where it points and as whom, such as `root@127.0.0.1:3306/shop` or the path of a SQLite file. */
    target: string;
    access: DatabaseAgentAccess;
    /* A SQLite file outside the project folder, which only a person opens. */
    outsideProject: boolean;
    file: DatabaseFile | null;
}

export interface AgentStructure extends TableStructure {
    file: DatabaseFile | null;
}

interface AgentTables {
    connection: string;
    schemas: string[];
    tables: { schema: string; name: string; kind: TableInfo['kind']; rowEstimate: number | null }[];
    file: DatabaseFile | null;
}

export interface AgentQuery {
    connection: string;
    schema: string | null;
    result: RowsResult;
    file: DatabaseFile | null;
}

interface AgentExecution {
    connection: string;
    results: StatementResult[];
    inTransaction: boolean;
    file: DatabaseFile | null;
}

export type DatabaseAgentHost = Pick<AgentDatabases, 'list' | 'tables' | 'describe' | 'query' | 'execute' | 'tableOf'>;

interface AgentDatabasesOptions {
    service: DatabaseCalls;
    connections: { connectionsOf(projectId: string): Promise<DatabaseConnection[]> };
    projects: { holdersOf(projectId: string): string[] };
    access: DatabaseAccessStore;
    passwords: DatabasePasswords;
    /* The folder of the machine's Chats project, which has no databases of its own. */
    scratchFolder: string;
}

function refuse(code: string, message: string, lines: string[] = []): never {
    throw new DatabaseAgentError(code, message, lines);
}

function describeTarget(config: DatabaseConnection['config']): string {
    if (config.engine === 'sqlite') {
        return config.path;
    }
    const text = (value: unknown): string => (typeof value === 'string' ? value : '');
    const tunnel = config.tunnel as { kind?: string; host?: string; user?: string; container?: string; port?: number } | undefined;
    const database = text(config.database) === '' ? '' : `/${text(config.database)}`;
    const user = text(config.user);
    if (tunnel?.kind === 'docker') {
        return `${user}@docker:${text(tunnel.container)}:${tunnel.port ?? 3306}${database}`;
    }
    const server = text(config.socket) !== '' ? text(config.socket) : `${text(config.host)}:${typeof config.port === 'number' ? config.port : 3306}`;
    const through = tunnel?.kind === 'ssh' ? ` through ssh ${tunnel.user ? `${tunnel.user}@` : ''}${text(tunnel.host)}` : '';
    return `${user}@${server}${database}${through}`;
}

function toldFile(place: DatabasePlace, file: DatabaseFile | null): DatabaseFile | null {
    return place.worktree ? file : null;
}

async function fileWithin(folder: string, path: string): Promise<string | null> {
    const [root, file] = await Promise.all([realOrNull(folder), realOrNull(path)]);

    return root !== null && file !== null && isWithin(root, file) ? file : null;
}

function connectionLines(connections: readonly AgentConnection[]): string[] {
    return connections.map((connection) => `connection\t${field(connection.id)}\t${field(connection.name)}`);
}

const FAILURE_DETAILS: Partial<Record<string, string>> = {
    unsupported: 'database_query reads one statement that starts with SELECT or WITH',
    'read-only': 'A query runs on a read-only session; database execute writes, on a connection a person allowed to write'
};

/* A failure of the package, under its own code and the server's words, so an agent can fix its SQL. */
function failure(error: DatabaseError): never {
    const state = error.sqlState === undefined ? '' : ` (SQLSTATE ${error.sqlState})`;
    const detail = FAILURE_DETAILS[error.code];
    refuse(error.code, `${error.message}${state}`, detail === undefined ? [] : [`detail\t${detail}`]);
}

/*
 * The stored config a session opens, without the password, `readOnly` and `create` a file may hold,
 * and with the password a client handed over for exactly where the connection points now.
 */
export function openConfig(connection: DatabaseConnection, passwordOf: (target: string) => string | null): Record<string, unknown> {
    const { password: _password, readOnly: _readOnly, create: _create, ...stored } = connection.config;
    if (connection.config.engine === 'sqlite') {
        return stored;
    }
    const password = passwordOf(connectionTarget(connection.config));
    return password === null ? stored : { ...stored, password };
}

/*
 * The databases of a project as its agents reach them, and what a person sets for that. Every call
 * opens a session of its own under an owner of its own and releases it before it answers, so no
 * session, transaction or temporary table outlives the call. A read runs on a session opened read
 * only; a write needs the connection set to `write` by a person, which no tool can do.
 */
export class AgentDatabases {
    private readonly options: AgentDatabasesOptions;
    private readonly sinks = new ClientSinks();

    constructor(options: AgentDatabasesOptions) {
        this.options = options;
    }

    subscribe(clientId: string, sink: SessionSink): () => void {
        return this.sinks.subscribe(clientId, sink);
    }

    async accessFor(projectId: string, clientId: string): Promise<{ access: Record<string, DatabaseAgentAccess> }> {
        this.requireHolder(projectId, clientId);
        return { access: await this.levels(projectId) };
    }

    /* `local` is true only for a client that presented the local secret, the one that may let agents write. */
    async setAccess(
        projectId: string,
        connectionId: string,
        access: DatabaseAgentAccess,
        clientId: string,
        local: boolean
    ): Promise<{ access: Record<string, DatabaseAgentAccess> }> {
        this.requireHolder(projectId, clientId);
        if (access === 'write' && !local) {
            refuse('forbidden', 'Only a person on this machine can let agents write to a database');
        }
        if (access === 'write') {
            const connection = (await this.options.connections.connectionsOf(projectId)).find((candidate) => candidate.id === connectionId);
            if (!connection) {
                refuse('unknown-connection', `This project has no database connection ${connectionId}`);
            }
            await this.options.access.set(projectId, connectionId, { access, destination: await this.destinationOf(connection) });
        } else {
            await this.options.access.set(projectId, connectionId, { access });
        }
        const levels = await this.levels(projectId);
        this.announceAccess(projectId, levels, clientId);
        return { access: levels };
    }

    async levelOf(projectId: string, connection: DatabaseConnection): Promise<DatabaseAgentAccess> {
        return this.options.access.levelOf(projectId, connection.id, await this.destinationOf(connection));
    }

    /* The project's connections changed: what was set for one that is gone, or a write for where one no longer points, lapses. */
    async connectionsChanged(projectId: string, connections: readonly DatabaseConnection[]): Promise<void> {
        const destinations = await Promise.all(connections.map(async (connection) => [connection.id, await this.destinationOf(connection)] as const));
        if (await this.options.access.keep(projectId, Object.fromEntries(destinations))) {
            this.announceAccess(projectId, await this.levels(projectId));
        }
    }

    /* Each password is bound to where its connection points as it stands now; one that points elsewhere later gets none. */
    async handPasswords(projectId: string, clientId: string, passwords: Readonly<Record<string, string>>): Promise<void> {
        this.requireHolder(projectId, clientId);
        const connections = await this.options.connections.connectionsOf(projectId);
        const handed = connections.flatMap((connection) => {
            const password = passwords[connection.id];
            return password === undefined ? [] : [{ connectionId: connection.id, target: connectionTarget(connection.config), password }];
        });
        this.options.passwords.hand(projectId, clientId, handed);
    }

    /* The last client let the project go: its passwords go with it. A reload of a project still held keeps them. */
    letGo(projectId: string): void {
        if (this.options.projects.holdersOf(projectId).length === 0) {
            this.options.passwords.forget(projectId);
        }
    }

    close(): void {
        this.options.passwords.clear();
    }

    async list(place: DatabasePlace): Promise<AgentConnection[]> {
        return Promise.all((await this.connectionsOf(place)).map((connection) => this.agentConnection(place, connection)));
    }

    /* What an extension may query, by name alone. An agent is told of a connection a person turned off; an extension does not hear of one. */
    async usable(place: DatabasePlace): Promise<{ id: string; name: string }[]> {
        return (await this.list(place)).filter(({ access }) => access !== 'off').map(({ id, name }) => ({ id, name }));
    }

    /*
     * The connection and schema a database view names, by the id the project file keeps. The table itself is not
     * looked up: that would open a session, and a view of a table that is gone says so when a person opens it.
     */
    async tableOf(place: DatabasePlace, wanted: string, schema: string | null): Promise<{ connectionId: string; schema: string }> {
        const connection = await this.named(place, wanted);
        const resolved = schema ?? startDatabaseOf(connection);
        if (resolved === null) {
            refuse('schema-required', `${connection.name} starts in no database; name one with schema`);
        }
        return { connectionId: connection.id, schema: resolved };
    }

    async captureUiAccess(place: DatabasePlace): Promise<UiDatabaseGrant[]> {
        if (place.folder === this.options.scratchFolder) {
            return [];
        }
        // A capture that fails denies the reply every source for good, the git and file ones included.
        const connections = await this.connectionsOf(place).catch((error: unknown) => {
            console.error(`The databases of project ${place.projectId} could not be read for a UI block:`, errorText(error));

            return [];
        });

        return Promise.all(
            connections.map(async (connection) => ({
                id: connection.id,
                target: this.uiTarget(connection),
                access: await this.levelOf(place.projectId, connection),
                password: this.options.passwords.passwordOf(place.projectId, connection.id, connectionTarget(connection.config)) !== null
            }))
        );
    }

    async authorizeUiRead(place: DatabasePlace, wanted: string, grants: readonly UiDatabaseGrant[]): Promise<void> {
        await this.checkUiGrant(place, await this.named(place, wanted), grants);
    }

    async tables(place: DatabasePlace, caller: string, wanted: string, schema: string | null): Promise<AgentTables> {
        return this.withSession(place, caller, wanted, 'read', async ({ connection, file, call }) => {
            const { schemas } = await call<{ schemas: SchemaInfo[] }>('schemas', {});
            const own = schemas.filter((candidate) => !candidate.system).map((candidate) => candidate.name);
            const start = connection.config.engine === 'mysql' ? startDatabaseOf(connection) : null;
            const listed = schema !== null ? [schema] : start !== null ? [start] : own;
            const tables: AgentTables['tables'] = [];
            for (const name of listed) {
                const found = await call<{ tables: TableInfo[] }>('tables', { schema: name });
                tables.push(...found.tables.map((table) => ({ schema: name, name: table.name, kind: table.kind, rowEstimate: table.rowEstimate })));
            }
            return { connection: connection.name, schemas: own, tables, file };
        });
    }

    async describe(place: DatabasePlace, caller: string, wanted: string, table: string, schema: string | null): Promise<AgentStructure> {
        return this.withSession(place, caller, wanted, 'read', async ({ connection, file, call }) => {
            const named = schema ?? (await this.schemaOf(connection, call));
            return { ...(await call<TableStructure>('structure', { schema: named, table })), file };
        });
    }

    async query(
        place: DatabasePlace,
        caller: string,
        wanted: string,
        sql: string,
        options: {
            schema: string | null;
            limit: number;
            signal?: AbortSignal;
            uiAccess?: readonly UiDatabaseGrant[];
        }
    ): Promise<AgentQuery> {
        return this.withSession(
            place,
            caller,
            wanted,
            'read',
            async ({ connection, file, call }) => {
                const result = await call<RowsResult>('page', {
                    sql,
                    offset: 0,
                    limit: options.limit,
                    cellLimit: AGENT_CELL_LIMIT,
                    ...(options.schema === null ? {} : { schema: options.schema })
                });
                return { connection: connection.name, schema: options.schema ?? startDatabaseOf(connection), result, file };
            },
            options.signal,
            options.uiAccess
        );
    }

    async execute(place: DatabasePlace, caller: string, wanted: string, sql: string, schema: string | null): Promise<AgentExecution> {
        return this.withSession(place, caller, wanted, 'write', async ({ connection, file, call }) => {
            const answer = await call<{ results: StatementResult[]; inTransaction: boolean }>('execute', {
                sql,
                limit: EXECUTE_ROW_LIMIT,
                cellLimit: AGENT_CELL_LIMIT,
                ...(schema === null ? {} : { schema })
            });
            return { connection: connection.name, ...answer, file };
        });
    }

    /* Only the levels a person set that still hold; a connection that is not in it is `read`. */
    private async levels(projectId: string): Promise<Record<string, DatabaseAgentAccess>> {
        const connections = await this.options.connections.connectionsOf(projectId);
        const levels = await Promise.all(connections.map(async (connection) => [connection.id, await this.levelOf(projectId, connection)] as const));
        return Object.fromEntries(levels.filter(([, access]) => access !== 'read'));
    }

    private announceAccess(projectId: string, access: Record<string, DatabaseAgentAccess>, except?: string): void {
        const event: SessionEvent = { event: 'database.agentAccess.changed', payload: { projectId, access } };
        for (const holder of this.options.projects.holdersOf(projectId)) {
            if (holder !== except) {
                this.sinks.to(holder, event);
            }
        }
    }

    private requireHolder(projectId: string, clientId: string): void {
        if (!this.options.projects.holdersOf(projectId).includes(clientId)) {
            refuse('project-not-found', `Project ${projectId} is not open on this client`);
        }
    }

    private async connectionsOf(place: DatabasePlace): Promise<DatabaseConnection[]> {
        if (place.folder === this.options.scratchFolder) {
            refuse(
                'database-no-project',
                'You are a chat in the Chats project, which has no databases; a person asks in a chat of the project whose databases they mean'
            );
        }
        return this.options.connections.connectionsOf(place.projectId);
    }

    private async agentConnection(place: DatabasePlace, connection: DatabaseConnection): Promise<AgentConnection> {
        const file = connection.config.engine === 'sqlite' ? await this.fileOf(place, connection.config.path) : null;
        const told = toldFile(place, file);

        return {
            id: connection.id,
            name: connection.name,
            engine: connection.config.engine,
            target: told?.path ?? describeTarget(connection.config),
            access: await this.levelOf(place.projectId, connection),
            outsideProject: connection.config.engine === 'sqlite' && file === null,
            file: told
        };
    }

    /*
     * The SQLite file a caller reaches through a connection: the one at the same place in its own worktree, else the one
     * in the project folder. Both are real paths, so a link cannot lead out of either; null when the file is in neither.
     */
    private async fileOf(place: DatabasePlace, path: string): Promise<DatabaseFile | null> {
        const { worktree } = place;

        if (worktree) {
            for (const candidate of [await counterpartOf(worktree, path), path]) {
                const own = candidate === null ? null : await fileWithin(worktree.path, candidate);

                if (own !== null) {
                    return { path: own, place: 'worktree' };
                }
            }
        }

        const file = await fileWithin(place.folder, path);

        return file === null ? null : { path: file, place: 'project' };
    }

    /* A connection by its id, or by a name no other connection of the project carries. */
    private async named(place: DatabasePlace, wanted: string): Promise<DatabaseConnection> {
        const connections = await this.connectionsOf(place);
        const byId = connections.find((connection) => connection.id === wanted);
        if (byId) {
            return byId;
        }
        const byName = connections.filter((connection) => connection.name.toLowerCase() === wanted.toLowerCase());
        if (byName.length === 1) {
            return byName[0]!;
        }
        const listed = await this.list(place);
        if (byName.length > 1) {
            refuse(
                'ambiguous-connection',
                `${byName.length} connections are called ${wanted}; name one by its id`,
                connectionLines(listed.filter((connection) => byName.some((candidate) => candidate.id === connection.id)))
            );
        }
        if (connections.length === 0) {
            refuse('unknown-connection', 'This project has no database connections; a person adds them in the Databases panel of the app');
        }
        refuse('unknown-connection', `This project has no database connection ${wanted}`, connectionLines(listed));
    }

    /*
     * Where a write grant holds: the server, its way in and the user, or the real file of a SQLite
     * connection, and the database it starts in. A MySQL grant is the server as that user, with the
     * start database part of its name, so pointing it at another database asks a person again.
     */
    private async destinationOf(connection: DatabaseConnection): Promise<string> {
        if (connection.config.engine !== 'sqlite') {
            return this.uiTarget(connection);
        }
        const { path } = connection.config;
        const file = await realOrSelf(path);
        return this.uiTarget({ ...connection, config: { ...connection.config, path: file } });
    }

    private uiTarget(connection: DatabaseConnection): string {
        // UI access travels to clients; keep a fingerprint instead of connection secrets.
        return createHash('sha256')
            .update(JSON.stringify([connectionTarget(connection.config), startDatabaseOf(connection)]))
            .digest('hex');
    }

    /*
     * A UI read holds only while the connection is still the one captured and still readable. One known to
     * have a password needs it in memory; any other opens without one, and the server decides.
     */
    private async checkUiGrant(place: DatabasePlace, connection: DatabaseConnection, grants: readonly UiDatabaseGrant[]): Promise<void> {
        const original = grants.find((grant) => grant.id === connection.id);
        if (
            !original ||
            original.access === 'off' ||
            original.target !== this.uiTarget(connection) ||
            (await this.levelOf(place.projectId, connection)) === 'off'
        ) {
            refuse('database-access-off', 'This database was not readable for the agent that wrote this, or is no longer readable.');
        }
        const { password } = await this.configFor(place, connection, 'read');
        if (connection.config.engine === 'mysql' && !password && (original.password || connection.config.password)) {
            refuse('database-locked', 'This machine no longer holds the password for this database.');
        }
    }

    private async schemaOf(connection: DatabaseConnection, call: SessionCall): Promise<string> {
        const fallback = startDatabaseOf(connection);
        if (fallback !== null) {
            return fallback;
        }
        const { schemas } = await call<{ schemas: SchemaInfo[] }>('schemas', {});
        refuse(
            'schema-required',
            `${connection.name} starts in no database; name one with schema`,
            schemas.filter((schema) => !schema.system).map((schema) => `schema\t${schema.name}`)
        );
    }

    /* The config a session opens: the stored one, the password a client handed over for exactly that target, and read only for a read. */
    private async configFor(
        place: DatabasePlace,
        connection: DatabaseConnection,
        mode: 'read' | 'write'
    ): Promise<{ config: Record<string, unknown>; password: boolean; file: DatabaseFile | null }> {
        const stored = openConfig(connection, (target) => this.options.passwords.passwordOf(place.projectId, connection.id, target));
        const readOnly = mode === 'read' ? { readOnly: true } : {};
        if (connection.config.engine === 'sqlite') {
            const file = await this.fileOf(place, connection.config.path);
            if (file === null) {
                refuse(
                    'database-outside-project',
                    `The file of ${connection.name} is not inside the project folder${place.worktree ? ' or your worktree' : ''}, or does not exist; only a person opens a SQLite file elsewhere, in the Databases panel of the app`
                );
            }
            return { config: { ...stored, path: file.path, ...readOnly }, password: false, file: toldFile(place, file) };
        }
        return { config: { ...stored, ...readOnly }, password: 'password' in stored, file: null };
    }

    private async withSession<T>(
        place: DatabasePlace,
        caller: string,
        wanted: string,
        mode: 'read' | 'write',
        work: (session: { connection: DatabaseConnection; file: DatabaseFile | null; call: SessionCall }) => Promise<T>,
        signal?: AbortSignal,
        uiAccess?: readonly UiDatabaseGrant[]
    ): Promise<T> {
        const connection = await this.named(place, wanted);
        const access = await this.levelOf(place.projectId, connection);
        if (access === 'off') {
            refuse(
                'database-access-off',
                `A person turned ${connection.name} off for agents; ask them, who can turn it on in the connections dialog of the app`
            );
        }
        if (mode === 'write' && access !== 'write') {
            refuse(
                'database-write-off',
                `Agents may only read ${connection.name}; a person on this machine can allow writing in the connections dialog of the app, or run the statements themselves`
            );
        }
        if (uiAccess) {
            await this.checkUiGrant(place, connection, uiAccess);
        }
        const { config, password, file } = await this.configFor(place, connection, mode);
        return inOwnedSession(
            {
                service: this.options.service,
                owner: agentOwner(caller),
                connection: config,
                limitMs: AGENT_DATABASE_LIMIT_MS,
                fail: (method, error, timedOut) => {
                    if (timedOut) {
                        refuse(
                            'database-timeout',
                            `The call took longer than ${AGENT_DATABASE_LIMIT_MS / 1000} s and was stopped; narrow the query or add a LIMIT`
                        );
                    }
                    if (method === 'open' && error.code === 'auth-failed' && connection.config.engine === 'mysql' && !password) {
                        refuse(
                            'database-locked',
                            `${connection.name} needs a password this machine does not have; the person opens this project in the Ruimte app on a desktop that has it saved, which hands it to the machine`
                        );
                    }
                    return failure(error);
                },
                ...(signal === undefined ? {} : { abort: { signal, stopped: () => refuse('database-timeout', 'This UI query was stopped.') } })
            },
            (call) => work({ connection, file, call })
        );
    }
}
