import type { UiLiveNodeState, UiLiveStatus } from '@adecore/agents-react/chat/ui';
import { UI_HOST_LIMITS, uiInputValues, uiNodeQueries, type UiBlock, type UiState, type UiViewNode } from '@adecore/intelligent-ui';
import { messageOf } from '@adecore/ui';
import { useEffect, useRef, useState } from 'react';
import type { UiBlockPort, UiBlockReading, UiInputs, UiReads } from './port';

// A dragged slider reads the value it rests on.
const SETTLE_MS = 300;

interface Held {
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
    nodeState(nodeId: string): UiLiveNodeState | undefined;
}

function aboutOf(block: UiBlock, inputs: UiInputs): string {
    return JSON.stringify([block.revision, inputs]);
}

/*
 * Reads the queries of a block while it is in view and its page is, every ten seconds, and puts each fresh
 * value in the state the block is drawn from. A read that fails keeps the value there was.
 */
export function useLiveQueries(block: UiBlock, state: UiState, port: UiBlockPort, element: HTMLElement | null): LiveQueries {
    const [held, setHeld] = useState<Record<string, Held>>({});
    const latest = useRef(port);
    const firstRead = useRef(true);
    const names = Object.keys(block.queries);
    const inputs = JSON.stringify(uiInputValues(block, state));
    const about = aboutOf(block, JSON.parse(inputs) as UiInputs);

    useEffect(() => {
        latest.current = port;
    }, [port]);

    useEffect(() => {
        const queries = Object.keys(block.queries).slice(0, UI_HOST_LIMITS.queries);

        if (element === null || queries.length === 0 || !block.complete) {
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

                setHeld((before) => ({
                    ...before,
                    [name]: {
                        about,
                        last: answer,
                        ...(answer.state === 'fresh'
                            ? { freshAt: answer.readAt, readId: answer.readId ?? null }
                            : before[name]?.about === about
                              ? { freshAt: before[name].freshAt, readId: before[name].readId }
                              : { freshAt: null, readId: null })
                    }
                }));
            }

            reading = false;

            if (watched()) {
                plan(UI_HOST_LIMITS.refreshMilliseconds);
            }
        };

        const start = (): void => {
            if (watched() && timer === null) {
                plan(firstRead.current ? 0 : SETTLE_MS);
                firstRead.current = false;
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
        start();

        return () => {
            stopped = true;
            observer?.disconnect();
            document.removeEventListener('visibilitychange', start);

            if (timer !== null) {
                clearTimeout(timer);
            }
        };
    }, [block, state, element, inputs, about]);

    if (names.length === 0) {
        return { status: null, ready: true, reads: {}, nodeState: () => undefined };
    }

    const current = names.map((name) => (held[name]?.about === about ? held[name] : undefined));
    const troubled = names.find((_, index) => current[index] !== undefined && current[index].last.state !== 'fresh');
    const trouble = troubled === undefined ? undefined : held[troubled]?.last;
    const unread = current.some((entry) => entry === undefined);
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
        ready: current.every((entry) => typeof entry?.freshAt === 'number' && entry.last.state !== 'refused'),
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
