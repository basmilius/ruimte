import { messageOf } from '@adecore/ui';
import { PROJECT_SEARCH_KINDS, type ProjectSearchHit, type ProjectSearchKind, type ProjectSearchResult } from '@ruimte/contracts';
import { useEffect, useRef, useState } from 'react';
import { perform } from '@/action-port/perform';
import { currentEndpointId } from '@/state/current-endpoint';
import { fireAndForget } from '@/transport-api/transport';
import { machineFor } from '@/workspace/connections';

// The same pause the search in files takes: a typed word is one search.
const SEARCH_DEBOUNCE_MS = 140;

/* What was asked and for which project, kept with the answer: it is what says whether the answer is the one being waited for. */
export interface KindAnswer {
    projectId: string;
    query: string;
    hits: readonly ProjectSearchHit[];
    truncated: boolean;
    failed: ProjectSearchResult['failed'];
    failure: string | null;
}

export interface KindState extends Pick<KindAnswer, 'hits' | 'truncated' | 'failed' | 'failure'> {
    busy: boolean;
}

export type ProjectSearchState = Readonly<Record<ProjectSearchKind, KindState>>;

const IDLE: KindState = { hits: [], truncated: false, failed: [], failure: null, busy: false };

/* The answer of one kind as the list shows it. Hits of the search before this one stay up while the next is on its way, never counted as current. */
export function kindState(answer: KindAnswer | undefined, projectId: string | null, query: string): KindState {
    const trimmed = query.trim();

    if (projectId === null || trimmed === '') {
        return IDLE;
    }

    if (answer === undefined || answer.projectId !== projectId) {
        return { ...IDLE, busy: true };
    }

    const { hits, truncated, failed, failure } = answer;

    return answer.query === trimmed ? { hits, truncated, failed, failure, busy: false } : { ...IDLE, hits, busy: true };
}

let searches = 0;

/*
 * What the machine finds in the project for the query being typed, each kind asked on its own so the list fills as they
 * answer. A new query, or the palette closing, asks the machine to stop the search before it, and an answer that was
 * outrun is dropped.
 */
export function useProjectSearch(projectId: string | null, query: string): ProjectSearchState {
    const [answers, setAnswers] = useState<Partial<Record<ProjectSearchKind, KindAnswer>>>({});
    const generation = useRef(0);
    const trimmed = query.trim();

    useEffect(() => {
        const mine = ++generation.current;

        if (projectId === null || trimmed === '') {
            return;
        }

        const searchId = `project-${(searches += 1)}`;
        const endpointId = currentEndpointId();
        let started = false;
        const settle = (kind: ProjectSearchKind, answer: Omit<KindAnswer, 'projectId' | 'query'>): void => {
            if (mine === generation.current) {
                setAnswers((current) => ({ ...current, [kind]: { ...answer, projectId, query: trimmed } }));
            }
        };
        const timer = window.setTimeout(() => {
            started = true;

            for (const kind of PROJECT_SEARCH_KINDS) {
                perform('project.search', { query: trimmed, kind, searchId })
                    .then(({ hits, truncated, failed }) => settle(kind, { hits, truncated, failed, failure: null }))
                    .catch((e: unknown) => settle(kind, { hits: [], truncated: false, failed: [], failure: messageOf(e) }));
            }
        }, SEARCH_DEBOUNCE_MS);

        return () => {
            window.clearTimeout(timer);

            if (started) {
                void fireAndForget('project.searchCancel', machineFor(endpointId)?.transport.request('project.searchCancel', { searchId }));
            }
        };
    }, [projectId, trimmed]);

    return {
        chats: kindState(answers.chats, projectId, trimmed),
        agents: kindState(answers.agents, projectId, trimmed),
        plans: kindState(answers.plans, projectId, trimmed),
        output: kindState(answers.output, projectId, trimmed),
        commits: kindState(answers.commits, projectId, trimmed)
    };
}

export function hitId(hit: ProjectSearchHit): string {
    switch (hit.type) {
        case 'message':
            return `message:${hit.chatId}:${hit.itemId}`;
        case 'result':
            return `result:${hit.taskId}`;
        case 'plan':
            return `plan:${hit.chatId}:${hit.planId}`;
        case 'artifact':
            return `artifact:${hit.artifactId}`;
        case 'commit':
            return `commit:${hit.hash}`;
    }
}
