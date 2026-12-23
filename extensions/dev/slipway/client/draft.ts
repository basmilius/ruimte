import { getServer, host, useLocale, useStorage, useViews } from '@ruimte/extension/client';
import { useEffect, useRef } from 'react';
import type { Api, Place } from '../server';
import { STEPS, type Step } from '../shared/checklist';
import { drawRelease, type Picture } from '../shared/diagram';
import type { Say } from './words';

export interface Draft {
    id: string;
    version: string;
    since: string | null;

    /** The newest commit the notes were drafted from. */
    head: string;

    commits: number;
    notes: string;

    /** The notes as the person had them, until they keep what the agent wrote. */
    beforePolish: string | null;

    /** The version of the changelog file a commit that failed left behind. */
    written: string | null;

    commit: { hash: string; branch: string } | null;
    branch: string | null;
    report: number | null;
    diagram: string | null;
}

const NO_DRAFTS: Record<string, Draft> = {};

export function stepsDone(draft: Draft): Step[] {
    const done: Record<Step, boolean> = {
        notes: draft.commit !== null || draft.report !== null,
        changelog: draft.commit !== null,
        branch: draft.branch !== null,
        report: draft.report !== null,
        push: false
    };

    return STEPS.filter((step) => done[step]);
}

export function pictureOf(draft: Draft, t: Say): Picture {
    return drawRelease({
        title: t('diagram.title', { version: draft.version }),
        since: draft.since ?? t('since.start'),
        commits: t('commits', { count: draft.commits }),
        done: stepsDone(draft),
        label: (step) => t(`step.${step}`),
        details: {
            ...(draft.commit === null ? {} : { changelog: draft.commit.hash.slice(0, 7) }),
            ...(draft.branch === null ? {} : { branch: draft.branch }),
            ...(draft.report === null ? {} : { report: t('report.version', { number: draft.report }) })
        }
    });
}

export interface DraftHandle {
    draft: Draft | null;

    /** Changes what is there now, also after an `await`, and brings the checklist and the diagram along when `follow` says so. */
    change(patch: Partial<Draft>, options?: { follow?: boolean }): void;

    start(draft: Draft): void;
    discard(): void;
}

/** The drafts of the project, one per repository, kept on the machine. */
export function useDrafts(place: Place): { drafts: Record<string, Draft>; handleOf(folder: string): DraftHandle } {
    const [drafts, setDrafts] = useStorage<Record<string, Draft>>('drafts', NO_DRAFTS, 'project');
    const { t } = useLocale();
    const views = useViews();
    const latest = useRef(drafts);

    useEffect(() => {
        latest.current = drafts;
    }, [drafts]);

    const save = (next: Record<string, Draft>) => {
        // The setter takes a value and no function, so a step that waited needs the drafts as they are by then.
        latest.current = next;
        setDrafts(next);
    };

    const follow = async (draft: Draft) => {
        const isThere = draft.diagram !== null && views.some((view) => view.id === draft.diagram);

        const answer = await getServer<Api>().follow(place, {
            id: draft.id,
            version: draft.version,
            done: stepsDone(draft),
            diagram: draft.diagram === null || !isThere ? null : { view: draft.diagram, picture: pictureOf(draft, t) }
        });

        if (!answer.ok || !answer.value.done) {
            host.notify(
                { t: 'follow.failed', values: { detail: answer.ok ? (answer.value.done ? '' : answer.value.detail) : answer.error.message } },
                { tone: 'error' }
            );
        }
    };

    const handleOf = (folder: string): DraftHandle => ({
        draft: drafts[folder] ?? null,
        change: (patch, options = {}) => {
            const current = latest.current[folder];

            if (current === undefined) {
                return;
            }

            const next = { ...current, ...patch };
            save({ ...latest.current, [folder]: next });

            if (options.follow === true) {
                void follow(next);
            }
        },
        start: (draft) => save({ ...latest.current, [folder]: draft }),
        discard: () => save(Object.fromEntries(Object.entries(latest.current).filter(([each]) => each !== folder)))
    });

    return { drafts, handleOf };
}
