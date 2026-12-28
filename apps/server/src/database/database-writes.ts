import type { DatabaseRequest, DatabaseResponse, StatementResult } from '@adecore/database/protocol';
import type { DatabaseConnection } from '@ruimte/contracts';

/* One write that reached the database. A schema or a table left out is not known. */
export interface DatabaseWrite {
    /* As the session was opened, so with a password when it had one. */
    config: DatabaseConnection['config'];
    structure: boolean;
    schema?: string;
    table?: string;
    statement: boolean;
}

type Change = Omit<DatabaseWrite, 'config'>;

interface OpenSession {
    owner: string;
    config: DatabaseConnection['config'];
    /* What a table without a schema of its own is in. */
    schema: string | undefined;
    inTransaction: boolean;
    /* Written in a transaction that is still open, which nobody else can see yet. */
    held: Change[];
}

const LEADING_COMMENTS = /^(?:\s+|--[^\n]*(?:\n|$)|#[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)+/;
const STRUCTURE = /^(?:create|alter|drop|rename|truncate)\b(?!\s+temp(?:orary)?\b)/i;
const ROWS = /^(?:insert|replace|update|delete|merge|load|call|with)\b/i;
const ROLLBACK = /^rollback\b(?!.*\bto\b)/is;

// `\x60` is the backtick, which a template cannot hold.
const PART = String.raw`(?:"(?:[^"]|"")+"|\x60(?:[^\x60]|\x60\x60)+\x60|\[[^\]]+\]|[\p{L}_][\p{L}\p{N}_$]*)`;
// The start skips the words before a name, and the end keeps a list of tables from reading as its first one, or as the first letters of it.
const NAME = String.raw`(?!(?:if|into|table)\s)(${PART})(?:\s*\.\s*(${PART}))?(?![\p{L}\p{N}_$]|\s*[.,])`;
const USE = new RegExp(String.raw`^use\s+(${PART})`, 'iu');

/* The statements that name the one table they write to. Any other one may write anywhere. */
const TARGETS = [
    String.raw`^(?:insert|replace)\s+(?:(?:low_priority|delayed|high_priority|ignore|or\s+\w+)\s+)*(?:into\s+)?${NAME}`,
    String.raw`^update\s+(?:(?:low_priority|ignore|or\s+\w+)\s+)*${NAME}\s+(?:(?:as\s+)?\w+\s+)?set\b`,
    String.raw`^delete\s+(?:(?:low_priority|quick|ignore)\s+)*from\s+${NAME}\s*(?:;|$|(?:as\s+\w+\s+)?(?:where|order|limit|returning)\b)`,
    String.raw`^(?:create|alter|drop)\s+table\s+(?:if\s+(?:not\s+)?exists\s+)?${NAME}`,
    String.raw`^truncate\s+(?:table\s+)?${NAME}`
].map((source) => new RegExp(source, 'iu'));

function unquoted(name: string): string {
    const quote = name[0]!;

    if (quote === '[') {
        return name.slice(1, -1);
    }

    return quote === '"' || quote === '`' ? name.slice(1, -1).replaceAll(quote + quote, quote) : name;
}

function targetOf(sql: string, schema: string | undefined): Pick<Change, 'schema' | 'table'> {
    for (const target of TARGETS) {
        const [, first, second] = sql.match(target) ?? [];

        if (first !== undefined) {
            const named = second === undefined ? schema : unquoted(first);

            return { ...(named === undefined ? {} : { schema: named }), table: unquoted(second ?? first) };
        }
    }

    return {};
}

function changeOf(result: StatementResult, sql: string, schema: string | undefined): Change | null {
    if (result.kind === 'error') {
        return null;
    }

    if (STRUCTURE.test(sql)) {
        return { structure: true, statement: true, ...targetOf(sql, schema) };
    }

    // What a procedure did is not in the count of its call. A count of a WITH that only read comes with rows.
    const wrote =
        /^call\b/i.test(sql) ||
        (result.kind === 'done' ? result.affected > 0 : result.rows.length > 0 && (!/^with\b/i.test(sql) || /\breturning\b/i.test(sql)));

    return ROWS.test(sql) && wrote ? { structure: false, statement: true, ...targetOf(sql, schema) } : null;
}

/* One change per table for rows, and one for the structure, since a client reads the schema again for each of those. */
function together(changes: readonly Change[]): Change[] {
    const rows = new Map(
        changes.filter((change) => !change.structure).map((change) => [JSON.stringify([change.schema, change.table, change.statement]), change])
    );
    const [first, ...others] = changes.filter((change) => change.structure);

    if (first === undefined) {
        return [...rows.values()];
    }

    const { schema, table, ...structure } = first;
    const sameSchema = schema !== undefined && others.every((change) => change.schema === schema);
    const sameTable = sameSchema && table !== undefined && others.every((change) => change.table === table);

    return [{ ...structure, ...(sameSchema ? { schema } : {}), ...(sameTable ? { table } : {}) }, ...rows.values()];
}

function startSchema(config: DatabaseConnection['config']): string | undefined {
    if (config.engine === 'sqlite') {
        return 'main';
    }

    return typeof config.database === 'string' && config.database !== '' ? config.database : undefined;
}

/*
 * Reads what was written off the requests of every session and their answers. A write in a transaction
 * counts once it is committed, and one that is rolled back or whose session closes never does.
 */
export class WriteTracker {
    private readonly sessions = new Map<string, OpenSession>();

    /* `sent` is as it came in, and a request whose answer is ok had the shape of the protocol. */
    observe(sent: unknown, response: DatabaseResponse, owner: string): DatabaseWrite[] {
        if (!response.ok) {
            this.failed(sent, response);

            return [];
        }

        const request = sent as DatabaseRequest;

        if (request.method === 'open') {
            const config = request.params.connection as DatabaseConnection['config'];
            const { session } = response.result as { session: string };
            this.sessions.set(session, { owner, config, schema: startSchema(config), inTransaction: false, held: [] });

            return [];
        }

        const id = 'session' in request.params ? request.params.session : null;
        const session = id === null ? undefined : this.sessions.get(id);

        if (id === null || session === undefined) {
            return [];
        }

        switch (request.method) {
            case 'close':
                this.sessions.delete(id);

                return [];
            case 'apply':
            case 'import': {
                const { schema, table } = request.params;
                session.held.push({ structure: false, statement: false, schema, table });

                break;
            }
            case 'execute': {
                const { results, inTransaction } = response.result as { results: readonly StatementResult[]; inTransaction: boolean };
                session.schema = request.params.schema ?? session.schema;
                this.executed(session, results);
                session.inTransaction = inTransaction;

                break;
            }
            case 'transaction':
                session.inTransaction = (response.result as { active: boolean }).active;

                if (request.params.action === 'rollback') {
                    session.held = [];
                }

                break;
            default:
                return [];
        }

        if (session.inTransaction || session.held.length === 0) {
            return [];
        }

        const writes = together(session.held).map((change) => ({ ...change, config: session.config }));
        session.held = [];

        return writes;
    }

    release(owner: string): void {
        for (const [id, session] of this.sessions) {
            if (session.owner === owner) {
                this.sessions.delete(id);
            }
        }
    }

    private executed(session: OpenSession, results: readonly StatementResult[]): void {
        for (const result of results) {
            const sql = result.sql.replace(LEADING_COMMENTS, '');
            const used = sql.match(USE)?.[1];

            if (result.kind === 'error') {
                // The server can end the transaction along with the statement, which takes what was in it.
                if (result.error.inTransaction === false && session.inTransaction) {
                    session.held = [];
                }
            } else if (ROLLBACK.test(sql)) {
                session.held = [];
            } else if (used !== undefined) {
                session.schema = unquoted(used);
            }

            const change = changeOf(result, sql, session.schema);

            if (change !== null) {
                session.held.push(change);
            }
        }
    }

    private failed(sent: unknown, response: Extract<DatabaseResponse, { ok: false }>): void {
        const id = (sent as { params?: { session?: unknown } } | null)?.params?.session;
        const session = typeof id === 'string' ? this.sessions.get(id) : undefined;

        if (session !== undefined && response.error.inTransaction === false) {
            session.inTransaction = false;
            session.held = [];
        }
    }
}
