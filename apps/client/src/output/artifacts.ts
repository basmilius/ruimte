import type { ArtifactListPayload, ArtifactListResult, ArtifactSummary } from '@ruimte/contracts';
import { useContext, useEffect } from 'react';
import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { OutputProjectContext } from '@/output/chat-scope';
import { memoByIdentity } from '@/state/identity-memo';
import { endpointKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { machineTransport, pool } from '@/transport';
import type { Transport } from '@/transport-api/transport';
import { machineAnswers } from '@/transport/features';
import { startMachineWatch } from '@/transport/machine-watch';

/*
 * What a machine keeps in Output, as the surfaces on screen asked for it: the panel the whole list, the
 * chats of a project the list of that project. One `artifact.watch` per machine serves them all, held
 * while any of them is on screen, and every change it reports reads each list again and bumps the
 * artifact's revision, which an open artifact view reads again on.
 */

interface ArtifactListRow {
    status: 'loading' | 'ready' | 'failed';
    artifacts: ArtifactSummary[];

    /** What chats of the listed project made while in another one; undefined from a machine that does not say which chats made an item. */
    elsewhere?: ArtifactSummary[];
}

interface ArtifactsStore {
    /* By `endpointKey(endpointId, queryKey)`. */
    lists: Readonly<Record<string, ArtifactListRow>>;
    /* By `endpointKey(endpointId, artifactId)`: how often the machine said the artifact changed. */
    revisions: Readonly<Record<string, number>>;
}

export const useArtifacts = create<ArtifactsStore>(() => ({ lists: {}, revisions: {} }));

interface MachineWatch {
    users: number;
    queries: Map<string, { payload: ArtifactListPayload; users: number; generation: number }>;
    stop(): void;
}

const watches = new Map<string, MachineWatch>();

function queryKeyOf(payload: ArtifactListPayload): string {
    return `list:${payload.projectId ?? ''}:${payload.chatId ?? ''}`;
}

/* The summaries of a new answer, each the object of the last one while it says the same, so a chat redraws only for an item of its own. */
function keepUnchanged(before: readonly ArtifactSummary[], next: ArtifactSummary[]): ArtifactSummary[] {
    const known = new Map(before.map((summary) => [summary.artifactId, summary]));

    return next.map((summary) => {
        const last = known.get(summary.artifactId);

        return last !== undefined && JSON.stringify(last) === JSON.stringify(summary) ? last : summary;
    });
}

function readyRow(before: ArtifactListRow | undefined, { artifacts, elsewhere }: ArtifactListResult): ArtifactListRow {
    return {
        status: 'ready',
        artifacts: keepUnchanged(before?.artifacts ?? [], artifacts),
        ...(elsewhere === undefined ? {} : { elsewhere: keepUnchanged(before?.elsewhere ?? [], elsewhere) })
    };
}

function setList(key: string, row: ArtifactListRow): void {
    useArtifacts.setState((state) => ({ lists: { ...state.lists, [key]: row } }));
}

function refreshQuery(endpointId: string, transport: Transport, queryKey: string): void {
    const query = watches.get(endpointId)?.queries.get(queryKey);
    if (query === undefined || !machineAnswers(pool.statusOf(endpointId), 'artifact.list')) {
        return;
    }
    const generation = ++query.generation;
    const key = endpointKey(endpointId, queryKey);
    transport
        .request('artifact.list', query.payload)
        .then((result) => {
            if (watches.get(endpointId)?.queries.get(queryKey)?.generation === generation) {
                setList(key, readyRow(useArtifacts.getState().lists[key], result));
            }
        })
        .catch(() => {
            if (watches.get(endpointId)?.queries.get(queryKey)?.generation === generation) {
                const current = useArtifacts.getState().lists[key];
                // A list that was there stays while the link is down; the next open reads it again.
                setList(key, current?.status === 'ready' ? current : { status: 'failed', artifacts: [] });
            }
        });
}

function startWatch(endpointId: string): MachineWatch {
    const queries: MachineWatch['queries'] = new Map();
    const refreshAll = (): void => {
        const transport = machineTransport(endpointId);

        for (const queryKey of queries.keys()) {
            refreshQuery(endpointId, transport, queryKey);
        }
    };
    const stop = startMachineWatch(endpointId, {
        watch: 'artifact.watch',
        unwatch: 'artifact.unwatch',
        refresh: refreshAll,
        listen: (transport) => [
            transport.on('artifact.changed', ({ artifactId }) => {
                const key = endpointKey(endpointId, artifactId);
                useArtifacts.setState((state) => ({ revisions: { ...state.revisions, [key]: (state.revisions[key] ?? 0) + 1 } }));
                refreshAll();
            })
        ]
    });

    return { users: 0, queries, stop };
}

export function holdArtifacts(endpointId: string, payload: ArtifactListPayload | null): () => void {
    let machine = watches.get(endpointId);
    if (machine === undefined) {
        machine = startWatch(endpointId);
        watches.set(endpointId, machine);
    }
    machine.users += 1;
    const queryKey = payload === null ? null : queryKeyOf(payload);
    if (payload !== null && queryKey !== null) {
        const query = machine.queries.get(queryKey) ?? { payload, users: 0, generation: 0 };
        query.users += 1;
        machine.queries.set(queryKey, query);
        if (query.users === 1) {
            refreshQuery(endpointId, machineTransport(endpointId), queryKey);
        }
    }
    let released = false;
    return () => {
        if (released) {
            return;
        }
        released = true;
        const current = watches.get(endpointId);
        if (current === undefined) {
            return;
        }
        if (queryKey !== null) {
            const query = current.queries.get(queryKey);
            if (query !== undefined && --query.users <= 0) {
                current.queries.delete(queryKey);
            }
        }
        if (--current.users <= 0) {
            current.stop();
            watches.delete(endpointId);
        }
    };
}

/* Everything a machine keeps in Output, out of lists the caller subscribed to; undefined while nothing read it. */
export function wholeListOf(lists: ArtifactsStore['lists'], endpointId: string): ArtifactListRow | undefined {
    return lists[endpointKey(endpointId, queryKeyOf({}))];
}

export function useArtifactList(endpointId: string, payload: ArtifactListPayload, answers: boolean): ArtifactListRow | null {
    const queryKey = queryKeyOf(payload);
    const key = endpointKey(endpointId, queryKey);
    const projectId = payload.projectId;
    const chatId = payload.chatId;
    useEffect(() => {
        if (!answers) {
            return;
        }
        return holdArtifacts(endpointId, { ...(projectId === undefined ? {} : { projectId }), ...(chatId === undefined ? {} : { chatId }) });
    }, [endpointId, projectId, chatId, answers]);
    const row = useArtifacts((state) => state.lists[key]);
    if (!answers) {
        return null;
    }
    return row ?? LOADING;
}

/* The items of a project's list by the chat that made them, worked out once for every chat that reads it. */
const madeByChat = memoByIdentity((row: ArtifactListRow): ReadonlyMap<string, ArtifactSummary[]> => {
    const byChat = new Map<string, ArtifactSummary[]>();

    for (const summary of [...row.artifacts, ...(row.elsewhere ?? [])]) {
        for (const chatId of summary.chatIds ?? []) {
            const made = byChat.get(chatId);

            if (made === undefined) {
                byChat.set(chatId, [summary]);
            } else {
                made.push(summary);
            }
        }
    }

    return byChat;
});

/*
 * What a chat made, out of the one list of its project, which is the open one unless its surface says otherwise. A
 * machine whose list does not say which chats made an item, and a chat that runs on another machine than its project,
 * are asked about the chat alone.
 */
export function useChatArtifacts(endpointId: string, chatId: string, answers: boolean): readonly ArtifactSummary[] {
    const open = useProject((state) => (state.currentEndpointId === endpointId ? state.current?.projectId : undefined));
    const projectId = useContext(OutputProjectContext) ?? open;
    const projectKey = projectId === undefined ? null : endpointKey(endpointId, queryKeyOf({ projectId }));
    const chatKey = endpointKey(endpointId, queryKeyOf({ chatId }));
    const alone = useArtifacts((state) => {
        const row = projectKey === null ? undefined : state.lists[projectKey];

        return projectKey === null || (row?.status === 'ready' && row.elsewhere === undefined);
    });

    useEffect(() => (answers && projectId !== undefined ? holdArtifacts(endpointId, { projectId }) : undefined), [endpointId, projectId, answers]);
    useEffect(() => (answers && alone ? holdArtifacts(endpointId, { chatId }) : undefined), [endpointId, chatId, answers, alone]);

    return useArtifacts(
        useShallow((state) => {
            if (!answers) {
                return NO_ARTIFACTS;
            }

            if (alone) {
                return state.lists[chatKey]?.artifacts ?? NO_ARTIFACTS;
            }

            const row = projectKey === null ? undefined : state.lists[projectKey];

            return row === undefined ? NO_ARTIFACTS : (madeByChat(row).get(chatId) ?? NO_ARTIFACTS);
        })
    );
}

/* The same list for code outside a render; empty when no surface on screen holds it. */
export function listedArtifacts(endpointId: string, payload: ArtifactListPayload): readonly ArtifactSummary[] {
    return useArtifacts.getState().lists[endpointKey(endpointId, queryKeyOf(payload))]?.artifacts ?? [];
}

const LOADING: ArtifactListRow = { status: 'loading', artifacts: [] };
const NO_ARTIFACTS: readonly ArtifactSummary[] = [];

export function useArtifactRevision(endpointId: string, artifactId: string): number {
    return useArtifacts((state) => state.revisions[endpointKey(endpointId, artifactId)] ?? 0);
}

/* A fresh id for a save, so a retry of the same click lands once. */
export function newRequestId(): string {
    return crypto.randomUUID().replaceAll('-', '');
}
