import type { DatabaseConnection } from '@ruimte/contracts';
import { passwordTarget } from '@/database/secrets';
import { fireAndForget, TransportError } from '@/transport-api/transport';

/* How long an unchanged table list asks for nothing. Past it a column may have changed outside Ruimte, which the list does not show. */
export const UNCHANGED_LIST_MS = 5 * 60_000;

/* A request of the database views and what the machine answered, as the workspace's client sends and receives them. */
interface Exchange {
    request: { method?: unknown; params?: unknown };
    response: { ok?: unknown; result?: unknown };
}

/* The connections a session is for, and the tables it last listed per schema. */
interface Session {
    ids: string[];
    lists: Map<unknown, string>;
}

/* What a table list is compared by: names and kinds, since a row estimate moves without a change to the schema. */
function comparable(result: unknown): string {
    const { tables = [] } = (result ?? {}) as { tables?: { name?: unknown; kind?: unknown }[] };
    return JSON.stringify(tables.map(({ name, kind }) => [name, kind]));
}

/*
 * The schema list can stay cached while its tables change, so both reads refresh SQL analysis.
 * A changed table list arriving during a snapshot may be newer than that snapshot and needs one follow-up.
 * Every table tab lists the tables again and a snapshot reads the whole schema, so an unchanged list asks
 * only after a snapshot that failed or once the last one was asked for `UNCHANGED_LIST_MS` ago.
 */
export function snapshotTrigger(
    connections: () => readonly DatabaseConnection[],
    refresh: (connectionId: string) => Promise<void>,
    now: () => number = Date.now
) {
    const sessions = new Map<string, Session>();
    const askedAt = new Map<string, number>();
    const running = new Set<string>();
    const pending = new Set<string>();

    const ask = (connectionId: string, tables = false): void => {
        if (running.has(connectionId)) {
            if (tables) {
                pending.add(connectionId);
            }
            return;
        }
        running.add(connectionId);
        askedAt.set(connectionId, now());
        const asking = refresh(connectionId).catch((error: unknown) => {
            // The machine goes on reading a slow snapshot, so it does not count as failed.
            if (!(error instanceof TransportError && error.code === 'snapshot-slow')) {
                askedAt.delete(connectionId);
            }
            throw error;
        });
        void fireAndForget('refresh', asking).finally(() => {
            running.delete(connectionId);
            if (pending.delete(connectionId)) {
                ask(connectionId);
            }
        });
    };

    return ({ request, response }: Exchange): void => {
        if (response.ok !== true) {
            return;
        }
        const params = (request.params ?? {}) as { session?: unknown; schema?: unknown; connection?: DatabaseConnection['config'] };
        if (request.method === 'open' && params.connection !== undefined) {
            const session = (response.result as { session?: unknown } | null)?.session;
            const target = passwordTarget(params.connection);
            const ids = connections()
                .filter((connection) => passwordTarget(connection.config) === target)
                .map((connection) => connection.id);
            if (typeof session === 'string' && ids.length > 0) {
                sessions.set(session, { ids, lists: new Map() });
            }
            return;
        }
        if (typeof params.session !== 'string') {
            return;
        }
        const session = sessions.get(params.session);
        if (session === undefined) {
            return;
        }
        if (request.method === 'close') {
            sessions.delete(params.session);
        } else if (request.method === 'schemas') {
            session.ids.forEach((id) => ask(id));
        } else if (request.method === 'tables') {
            const list = comparable(response.result);
            const changed = session.lists.get(params.schema) !== list;
            session.lists.set(params.schema, list);
            for (const id of session.ids) {
                if (changed || now() - (askedAt.get(id) ?? -Infinity) >= UNCHANGED_LIST_MS) {
                    ask(id, true);
                }
            }
        }
    };
}
