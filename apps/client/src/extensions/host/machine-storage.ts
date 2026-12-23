import { messageOf } from '@adecore/ui';
import { useSyncExternalStore } from 'react';
import { extensionRequest } from '@/extensions/machine-request';
import { TransportError, type Transport } from '@/transport';

type StorageLink = Pick<Transport, 'request' | 'connection' | 'subscribeStatus' | 'on'>;

interface Entry {
    value: unknown;
    // Whether `value` is what the key holds, rather than nothing because the machine did not answer yet.
    loaded: boolean;
    // What the machine last said it holds, which a write it refused goes back to; null until it said anything.
    confirmed: { value: unknown } | null;
    readers: number;
    // Goes up with each write, so an answer to a read asked before it does not put the old value back.
    writes: number;
    listeners: Set<() => void>;
    read: () => void;
    stop: () => void;
}

/* What an extension keeps on a machine, one per machine, extension and key, so every surface that reads a key sees one value. */
const entries = new Map<string, Entry>();
// By the same name, the writes that wait for what a key holds: each builds on the one before it.
const waiting = new Map<string, Promise<void>>();

function entryKey(endpointId: string, id: string, key: string): string {
    return JSON.stringify([endpointId, id, key]);
}

function changed(entry: Entry): void {
    for (const listener of entry.listeners) {
        listener();
    }
}

/* What the machine holds, by its own word. */
function said(entry: Entry, value: unknown): void {
    entry.value = value;
    entry.loaded = true;
    entry.confirmed = { value };
    changed(entry);
}

// No machine, or one from before the extension API: it keeps what it had, or the initial value, as for a key never written.
function unreachable(e: unknown): boolean {
    return e instanceof TransportError && (e.code === 'unavailable' || e.code === 'not-connected');
}

/*
 * The first reader asks the machine, and again each time the connection opens, since what it said before may have
 * failed or changed meanwhile. A write from anywhere else, another window or `server/`, comes as
 * `extension.storageChanged`. The last reader lets the value go, so a surface drawn later reads it fresh.
 */
function subscribe(link: StorageLink, full: string, id: string, key: string, report: (text: string) => void, listener: () => void): () => void {
    let entry = entries.get(full);

    if (entry === undefined) {
        const created: Entry = {
            value: undefined,
            loaded: false,
            confirmed: null,
            readers: 0,
            writes: 0,
            listeners: new Set(),
            read,
            stop: () => undefined
        };

        function read(): void {
            const writes = created.writes;

            void extensionRequest(link, 'extension.storageGet', { id, key }).then(
                ({ value }) => {
                    if (entries.get(full) === created && created.writes === writes) {
                        said(created, value);
                    }
                },
                (e: unknown) => {
                    // An answer it could not read is no empty key: it says so, and shows what it had.
                    if (!unreachable(e)) {
                        report(`storage ${key}: ${messageOf(e)}`);
                    }
                }
            );
        }

        const stopStatus = link.subscribeStatus((status) => {
            if (status === 'open') {
                read();
            }
        });
        const stopChanges = link.on('extension.storageChanged', (change) => {
            if (change.id === id && change.key === key && entries.get(full) === created) {
                created.writes += 1;
                said(created, change.value);
            }
        });

        created.stop = () => {
            stopStatus();
            stopChanges();
        };
        entry = created;
        entries.set(full, created);
        read();
    }

    const held = entry;

    held.readers += 1;
    held.listeners.add(listener);

    return () => {
        held.listeners.delete(listener);
        held.readers -= 1;

        if (held.readers === 0 && entries.get(full) === held) {
            held.stop();
            entries.delete(full);
        }
    };
}

/* Where one key is kept, and where a refused write of it is told. */
interface Place {
    link: StorageLink;
    full: string;
    id: string;
    key: string;
    report: (text: string) => void;
}

/* Shows at once wherever the key is drawn; one the machine refuses goes back to what the machine holds. */
async function write({ link, full, id, key, report }: Place, next: unknown): Promise<void> {
    const entry = entries.get(full);
    const writes = entry === undefined ? 0 : ++entry.writes;

    if (entry !== undefined) {
        entry.value = next;
        entry.loaded = true;
        changed(entry);
    }

    try {
        await extensionRequest(link, 'extension.storageSet', { id, key, value: next });

        if (entry !== undefined) {
            entry.confirmed = { value: next };
        }
    } catch (e) {
        if (entry !== undefined && entries.get(full) === entry && entry.writes === writes) {
            entry.value = entry.confirmed?.value;
            entry.loaded = entry.confirmed !== null;
            changed(entry);

            // Its answer was passed over for the write that is now taken back.
            if (!entry.loaded) {
                entry.read();
            }
        }

        report(`storage ${key}: ${messageOf(e)}`);
    }
}

/*
 * Makes the next value from the last one. A key whose value is not here yet, or that nothing draws any more, is asked for it
 * first, one such write after the other, so none builds on `initial` or on what another is about to replace.
 */
function update(place: Place, make: (last: unknown) => unknown): void {
    const { link, full, id, key, report } = place;
    const held = entries.get(full);

    if (held?.loaded === true && !waiting.has(full)) {
        void write(place, make(held.value));

        return;
    }

    const turn = (waiting.get(full) ?? Promise.resolve()).then(async () => {
        try {
            const kept = entries.get(full)?.loaded === true ? null : await extensionRequest(link, 'extension.storageGet', { id, key });
            // It may have come in meanwhile, with a write the answer does not know of.
            const now = entries.get(full);

            await write(place, make(now?.loaded === true ? now.value : kept?.value));
        } catch (e) {
            report(`storage ${key}: ${messageOf(e)}`);
        }
    });

    waiting.set(full, turn);
    void turn.finally(() => {
        if (waiting.get(full) === turn) {
            waiting.delete(full);
        }
    });
}

/*
 * A key an extension keeps on the machine in front, shared by every surface that reads it. Null for a key kept on this
 * computer, which reads nothing here. The setter writes to the machine and the key it was drawn with, and `report` says why
 * a write was not kept.
 */
export function useMachineStorage<Value>(
    link: StorageLink,
    endpointId: string,
    id: string,
    key: string | null,
    initial: Value,
    report: (text: string) => void
): [Value, (next: Value | ((last: Value) => Value)) => void] {
    const full = key === null ? null : entryKey(endpointId, id, key);
    const value = useSyncExternalStore(
        (listener) => (full === null || key === null ? () => undefined : subscribe(link, full, id, key, report, listener)),
        () => (full === null ? undefined : entries.get(full)?.value)
    );

    return [
        value === undefined ? initial : (value as Value),
        (next) => {
            if (full === null || key === null) {
                return;
            }

            const place = { link, full, id, key, report };

            if (typeof next === 'function') {
                update(place, (last) => (next as (last: Value) => Value)(last === undefined ? initial : (last as Value)));
            } else {
                void write(place, next);
            }
        }
    ];
}
