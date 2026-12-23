import { getServer, host, useLocale, useStorage, useViews } from '@ruimte/extension/client';
import type { Api } from '../server';
import { STEPS, type Step } from '../shared/checklist';
import { drawRelease, type Picture } from '../shared/diagram';

type Say = (key: string, values?: Record<string, string | number>) => string;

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

    commit: { hash: string; branch: string; upstream: string | null } | null;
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

    /** Changes what is kept by then, also after an `await`, and brings the checklist and the diagram along when `follow` says so. */
    change(patch: Partial<Draft>, options?: { follow?: boolean }): void;

    start(draft: Draft): void;
    discard(): void;
}

/** The drafts of the project, one per repository, kept on the machine. */
export function useDrafts(): { drafts: Record<string, Draft>; handleOf(folder: string): DraftHandle } {
    const [drafts, setDrafts] = useStorage<Record<string, Draft>>('drafts', NO_DRAFTS, 'project');
    const { t } = useLocale();
    const views = useViews();

    const follow = async (draft: Draft) => {
        const isThere = draft.diagram !== null && views.some((view) => view.id === draft.diagram);

        const answer = await getServer<Api>().follow({
            id: draft.id,
            version: draft.version,
            done: stepsDone(draft),
            diagram: draft.diagram === null || !isThere ? null : { view: draft.diagram, picture: pictureOf(draft, t) }
        });

        if (!answer.ok) {
            host.notify({ t: 'follow.failed', values: { detail: answer.error.message } }, { tone: 'error' });
        }
    };

    const handleOf = (folder: string): DraftHandle => {
        const draft = drafts[folder] ?? null;

        return {
            draft,
            change: (patch, options = {}) => {
                setDrafts((kept) => {
                    const current = kept[folder];

                    return current === undefined ? kept : { ...kept, [folder]: { ...current, ...patch } };
                });

                if (options.follow === true && draft !== null) {
                    void follow({ ...draft, ...patch });
                }
            },
            start: (started) => setDrafts((kept) => ({ ...kept, [folder]: started })),
            discard: () => setDrafts((kept) => Object.fromEntries(Object.entries(kept).filter(([each]) => each !== folder)))
        };
    };

    return { drafts, handleOf };
}
