import { messageOf } from '@adecore/ui';
import { useSyncExternalStore } from 'react';
import { extensionRequest, type AskedLink } from '@/extensions/machine-request';
import { TransportError, type Transport } from '@/transport';

export type StorageLink = AskedLink & Pick<Transport, 'subscribeStatus' | 'on'>;

interface Entry {
    value: unknown;
    // Whether `value` is what the key holds, rather than nothing because the machine did not answer yet.
    loaded: boolean;
    // What the machine last said it holds, which a write it refused goes back to; null until it said anything.
    confirmed: { value: unknown } | null;
    readers: number;
    // Goes up with each write from here and each change heard, so an answer to a read asked before does not put the old value back.
    changes: number;
    // How many changes the machine told of.
    heard: number;
    // The writes from here the machine did not answer yet.
    open: number;
    // Whether the machine told of a change or refused a write while one was open, so what shows may not be what it holds.
    unsure: boolean;
    listeners: Set<() => void>;
    read: () => void;
    stop: () => void;
}

/* The writes of a key that wait their turn, since the first of them builds on a value that is not here yet. */
interface Queue {
    turn: Promise<void>;
    // What the last of them leaves the key at, once one named a value of its own; null while that hangs on what the key holds.
    leaves: { value: unknown } | null;
}

/* What an extension keeps on a machine, one per machine, extension and key, so every surface that reads a key sees one value. */
const entries = new Map<string, Entry>();
// By the same name as the entries.
const waiting = new Map<string, Queue>();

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
            changes: 0,
            heard: 0,
            open: 0,
            unsure: false,
            listeners: new Set(),
            read,
            stop: () => undefined
        };

        function read(): void {
            const { changes } = created;

            void extensionRequest(link, 'extension.storageGet', { id, key }).then(
                ({ value }) => {
                    if (entries.get(full) === created && created.changes === changes) {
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
                created.changes += 1;
                created.heard += 1;

                // It may be an earlier write from here coming back, which would undo what the person typed since.
                if (created.open > 0) {
                    created.confirmed = { value: change.value };
                    created.unsure = true;
                } else {
                    said(created, change.value);
                }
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

/* No write is open any more: shows what the machine holds, and asks for it where it never said. */
function settled(entry: Entry): void {
    entry.unsure = false;

    if (entry.confirmed !== null) {
        said(entry, entry.confirmed.value);

        return;
    }

    entry.value = undefined;
    entry.loaded = false;
    changed(entry);
    // Its answer was passed over for the write that is now taken back.
    entry.read();
}

/* Counts a write as open, and shows what it leaves the key at wherever that is drawn; null for one a later write already covers. */
function open({ full }: Place, shows: { value: unknown } | null): Entry | undefined {
    const entry = entries.get(full);

    if (entry !== undefined) {
        entry.changes += 1;
        entry.open += 1;

        if (shows !== null) {
            entry.value = shows.value;
            entry.loaded = true;
            changed(entry);
        }
    }

    return entry;
}

/*
 * Sends a write `open` counted. What it shows stays while a write is open. Once the machine answered them all, the key shows
 * what the machine holds: another client may have written meanwhile, or it refused one.
 */
async function send({ link, full, id, key, report }: Place, entry: Entry | undefined, next: unknown): Promise<void> {
    const heard = entry?.heard;

    try {
        await extensionRequest(link, 'extension.storageSet', { id, key, value: next });

        // What the machine told of since is at least as new as this write.
        if (entry !== undefined && entry.heard === heard) {
            entry.confirmed = { value: next };
        }
    } catch (e) {
        if (entry !== undefined) {
            entry.unsure = true;
        }

        report(`storage ${key}: ${messageOf(e)}`);
    }

    if (entry !== undefined) {
        entry.open -= 1;

        if (entry.open === 0 && entry.unsure && entries.get(full) === entry) {
            settled(entry);
        }
    }
}

/* Runs a write after those that wait, in the order they were asked. */
function enqueue(full: string, leaves: Queue['leaves'], run: (queue: () => Queue | undefined) => Promise<void>): void {
    const turn = (waiting.get(full)?.turn ?? Promise.resolve()).then(() => run(() => waiting.get(full)));
    const queue = { turn, leaves };

    waiting.set(full, queue);
    void turn.finally(() => {
        if (waiting.get(full) === queue) {
            waiting.delete(full);
        }
    });
}

/* A value of its own shows at once, and goes to the machine after the writes asked for before it. */
function write(place: Place, next: unknown): void {
    const entry = open(place, { value: next });

    if (waiting.has(place.full)) {
        enqueue(place.full, { value: next }, () => send(place, entry, next));
    } else {
        void send(place, entry, next);
    }
}

/*
 * Makes the next value from the last one. A key whose value is not here yet, or that nothing draws any more, is asked for it
 * first, one such write after the other, so none builds on `initial` or on what another is about to replace.
 */
function update(place: Place, make: (last: unknown) => unknown): void {
    const { link, full, id, key, report } = place;
    const queue = waiting.get(full);
    const held = queue === undefined ? entries.get(full) : undefined;
    const last = held?.loaded === true ? { value: held.value } : (queue?.leaves ?? null);

    if (last !== null) {
        write(place, make(last.value));

        return;
    }

    enqueue(full, null, async (queued) => {
        try {
            const kept = entries.get(full)?.confirmed ?? (await extensionRequest(link, 'extension.storageGet', { id, key }));
            // By the machine's own word, since what shows may be of a write that comes after this one. It may have come in meanwhile.
            const next = make((entries.get(full)?.confirmed ?? kept).value);

            await send(place, open(place, queued()?.leaves == null ? { value: next } : null), next);
        } catch (e) {
            report(`storage ${key}: ${messageOf(e)}`);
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
                write(place, next);
            }
        }
    ];
}
