import type { UiLiveNodeState, UiLiveStatus } from '@adecore/agents-react/chat/ui';
import { UI_CATALOG_VERSION, UI_HOST_LIMITS, uiInputValues, uiNodeQueries, UiState, type UiBlock, type UiViewNode } from '@adecore/intelligent-ui';
import { messageOf } from '@adecore/ui';
import { useEffect, useRef, useState } from 'react';
import type { UiBlockPort, UiBlockReading, UiInputs, UiReads } from './port';

// A dragged slider reads the value it rests on.
const SETTLE_MS = 300;
/* Answers for a read the host never tried, which say nothing about a value that stands. */
const NOT_TRIED = new Set(['busy', 'refresh-limit']);

export interface Held {
    /* The revision and the inputs the reading is about; another pair makes it no reading at all. */
    about: string;
    last: UiBlockReading;
    /* When the value on screen was read, which a failure after it leaves standing. */
    freshAt: number | null;
    readId: string | null;
}

interface LiveQueries {
    status: UiLiveStatus | null;
    /* Whether every query was read for the inputs as they stand and none is refused since, which a choice waits for. */
    ready: boolean;
    reads: UiReads;
    /* Reads now, for a host that said the readings on screen no longer hold. */
    refresh(): void;
    /* Whether what a written node shows was read for the inputs as they stand. */
    settled(nodeId: string): boolean;
    nodeState(nodeId: string): UiLiveNodeState | undefined;
}

function aboutOf(block: UiBlock, inputs: UiInputs): string {
    return JSON.stringify([block.revision, inputs]);
}

/* What stays of a block while it is off the page: its values, and the readings they came from. */
export interface KeptBlock {
    state: UiState;
    readings(): Record<string, Held>;
    keep(held: Record<string, Held>): void;
}

export function keptBlock(block: UiBlock): KeptBlock {
    let last: Record<string, Held> = {};

    return {
        state: new UiState(block),
        readings: () => last,
        keep: (held) => {
            last = held;
        }
    };
}

interface LiveQueriesOptions {
    block: UiBlock;
    kept: KeptBlock;
    port: UiBlockPort;
    /* Why the host can be asked nothing now, which stops the reading until it can. */
    closed: string | null;
    element: HTMLElement | null;
}

/*
 * Reads the queries of a block while it is in view and its page is, every ten seconds, and puts each fresh
 * value in the state the block is drawn from. A read that fails keeps the value there was.
 */
export function useLiveQueries({ block, kept, port, closed, element }: LiveQueriesOptions): LiveQueries {
    // The state changes in place; compiled, the inputs of the first render would stay and be read for ever.
    'use no memo';
    const { state } = kept;
    const [held, setHeld] = useState(() => kept.readings());
    const latest = useRef(port);
    const readNow = useRef<() => void>(() => undefined);
    // `at` stays null for a read that was cut short.
    const lastRead = useRef<{ about: string; at: number | null } | null>(null);
    const online = closed === null;
    const names = Object.keys(block.queries);
    const inputs = JSON.stringify(uiInputValues(block, state));
    const about = aboutOf(block, JSON.parse(inputs) as UiInputs);

    useEffect(() => {
        latest.current = port;
    }, [port]);

    // A block that comes back has its values from `kept`, and a link or a choice needs the readings they came from.
    useEffect(() => kept.keep(held), [kept, held]);

    // A host that comes back may have forgotten its readings, so the first one after it does not wait for the clock.
    useEffect(() => {
        if (!online) {
            lastRead.current = null;
        }
    }, [online]);

    useEffect(() => {
        const queries = Object.keys(block.queries).slice(0, UI_HOST_LIMITS.queries);

        if (element === null || queries.length === 0 || !block.complete || block.catalogVersion !== UI_CATALOG_VERSION || !online) {
            return;
        }

        let stopped = false;
        let inView = typeof IntersectionObserver === 'undefined';
        let timer: ReturnType<typeof setTimeout> | null = null;
        let reading = false;

        const plan = (delay: number): void => {
            if (timer !== null) {
                clearTimeout(timer);
            }

            timer = setTimeout(() => {
                timer = null;
                void read();
            }, delay);
        };

        const watched = (): boolean => !stopped && inView && document.visibilityState !== 'hidden';

        const read = async (): Promise<void> => {
            if (reading || !watched()) {
                return;
            }

            reading = true;
            const startedAt = Date.now();
            lastRead.current = { about, at: null };

            for (const name of queries) {
                const answer = await latest.current
                    .query(name, JSON.parse(inputs) as UiInputs)
                    .catch((e: unknown): UiBlockReading => ({ state: 'failed', readAt: Date.now(), code: 'unreadable', reason: messageOf(e) }));

                if (stopped) {
                    return;
                }

                if (answer.state === 'fresh') {
                    state.setQuery(name, answer.value, block);
                }

                setHeld((before) => {
                    const standing = before[name]?.about === about ? before[name] : null;

                    if (answer.state === 'failed' && NOT_TRIED.has(answer.code ?? '') && typeof standing?.freshAt === 'number') {
                        return before;
                    }

                    return {
                        ...before,
                        [name]: {
                            about,
                            last: answer,
                            ...(answer.state === 'fresh'
                                ? { freshAt: answer.readAt, readId: answer.readId ?? null }
                                : { freshAt: standing?.freshAt ?? null, readId: standing?.readId ?? null })
                        }
                    };
                });
            }

            reading = false;
            lastRead.current = { about, at: startedAt };

            if (watched()) {
                plan(UI_HOST_LIMITS.refreshMilliseconds);
            }
        };

        const start = (): void => {
            if (!watched()) {
                // A clock that ran on would make a block that comes back wait for it.
                if (timer !== null) {
                    clearTimeout(timer);
                    timer = null;
                }

                return;
            }

            if (timer === null && !reading) {
                const last = lastRead.current;
                const again = last?.about === about && last.at !== null ? last.at + UI_HOST_LIMITS.refreshMilliseconds - Date.now() : SETTLE_MS;
                plan(last === null ? 0 : Math.max(0, again));
            }
        };

        const observer =
            typeof IntersectionObserver === 'undefined'
                ? null
                : new IntersectionObserver((entries) => {
                      inView = entries.at(-1)?.isIntersecting ?? false;
                      start();
                  });

        observer?.observe(element);
        document.addEventListener('visibilitychange', start);
        readNow.current = () => plan(0);
        start();

        return () => {
            stopped = true;
            readNow.current = () => undefined;
            observer?.disconnect();
            document.removeEventListener('visibilitychange', start);

            if (timer !== null) {
                clearTimeout(timer);
            }
        };
    }, [block, state, element, inputs, about, online]);

    const refresh = (): void => readNow.current();

    if (names.length === 0) {
        return { status: null, ready: true, reads: {}, refresh, settled: () => true, nodeState: () => undefined };
    }

    const current = names.map((name) => (held[name]?.about === about ? held[name] : undefined));
    const troubled = names.find((_, index) => current[index] !== undefined && current[index].last.state !== 'fresh');
    const unread = current.some((entry) => entry === undefined);
    // Nothing reads while the host is closed, so a block it never read says why instead of that it is reading.
    const unreachable = unread && closed !== null ? { state: 'failed' as const, reason: closed, code: undefined } : undefined;
    const trouble = troubled === undefined ? unreachable : held[troubled]?.last;
    const readTimes = current.flatMap((entry) => (typeof entry?.freshAt === 'number' ? [entry.freshAt] : []));
    const queriesOf = uiNodeQueries(block);

    return {
        status: {
            state: trouble?.state ?? (unread ? 'reading' : 'fresh'),
            sources: names.map((name) => block.queries[name]!.source),
            readAt: readTimes.length === 0 ? null : Math.min(...readTimes),
            ...(troubled === undefined ? {} : { source: block.queries[troubled]!.source }),
            ...(trouble?.reason === undefined ? {} : { reason: trouble.reason }),
            ...(trouble?.code === undefined ? {} : { code: trouble.code })
        },
        reads: Object.fromEntries(names.flatMap((name, index) => (current[index]?.readId ? [[name, current[index].readId]] : []))),
        refresh,
        ready: current.every((entry) => typeof entry?.freshAt === 'number' && entry.last.state !== 'refused'),
        settled: (nodeId) => (queriesOf[nodeId] ?? []).every((name) => held[name]?.about === about && held[name].freshAt !== null),
        nodeState: (nodeId) => {
            const reads = queriesOf[nodeId];

            if (reads === undefined) {
                return undefined;
            }

            return reads.some((name) => held[name]?.about === about && held[name].last.state !== 'fresh') ? 'stale' : 'live';
        }
    };
}

/* An `Each` draws one written node several times, and only the written one is known to read a query. */
export function writtenIds(nodes: readonly UiViewNode[], into = new Map<string, string>()): Map<string, string> {
    for (const node of nodes) {
        into.set(node.id, node.sourceId ?? node.id);
        writtenIds(node.children, into);
    }

    return into;
}
