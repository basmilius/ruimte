import type { Connection, DatabaseClient } from '@adecore/database';
import { dirnameOf } from '@/paths/file-path';
import { orNull, type Transport } from '@/transport-api/transport';

/* Goes up when another connection than the one that asks committed something, and not for a file that was only opened. */
const DATA_VERSION = 'SELECT data_version FROM pragma_data_version';

interface SqliteFile {
    readonly client: Pick<DatabaseClient, 'session' | 'notifyRowsChange'>;
    readonly connection: Connection;
    readonly path: string;
    readonly transport: Pick<Transport, 'on'>;
}

const followed = new Map<string, { views: number; stop(): void }>();

/* The caller has the folder watched. A write the machine announced itself only moves the version on. */
function follow({ client, connection, path, transport }: SqliteFile): () => void {
    const folder = dirnameOf(path);
    let live = true;
    let known: unknown;

    const version = async (): Promise<unknown> => {
        const page = await orNull('data_version', client.session(connection).page(DATA_VERSION, { offset: 0, limit: 1 }));

        return page?.rows[0]?.[0];
    };

    // One after the other, so a write that was announced is known before its file is looked at.
    let reading = Promise.resolve();

    const read = (announced: boolean): void => {
        reading = reading.then(async () => {
            const now = live ? await version() : undefined;

            if (!live || now === undefined) {
                return;
            }

            const changed = known !== undefined && now !== known;
            known = now;

            if (changed && !announced) {
                client.notifyRowsChange({ connectionId: connection.id });
            }
        });
    };

    const offs = [
        transport.on('database.changed', (change) => {
            if (change.connectionId === connection.id) {
                read(true);
            }
        }),
        transport.on('fs.changed', ({ paths, changedPaths }) => {
            if (paths.includes(folder) && (changedPaths === undefined || changedPaths.some((changed) => changed === path || changed === `${path}-wal`))) {
                read(false);
            }
        })
    ];

    read(true);

    return () => {
        live = false;
        offs.forEach((off) => off());
    };
}

/* Follows the file of a SQLite connection once, for however many views show it. */
export function followSqliteFile(file: SqliteFile): () => void {
    const key = JSON.stringify([file.connection.id, file.path]);
    const entry = followed.get(key) ?? { views: 0, stop: follow(file) };
    entry.views += 1;
    followed.set(key, entry);

    return () => {
        entry.views -= 1;

        if (entry.views === 0) {
            followed.delete(key);
            entry.stop();
        }
    };
}
