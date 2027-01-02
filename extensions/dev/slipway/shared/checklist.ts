/** What a release goes through. The first and the last are the person's own. */
export const STEPS = ['notes', 'changelog', 'branch', 'report', 'push'] as const;
export type Step = (typeof STEPS)[number];

/** A type and no interface, since the data of a node has to be JSON and an interface is not assignable to that. */
export type Checklist = {
    /** The id of the draft it belongs to, so two releases on one canvas stay apart. */
    release: string;
    version: string;
    done: Step[];
    extra: { id: string; label: string; done: boolean }[];
};

export const EMPTY_CHECKLIST: Checklist = {
    release: '',
    version: '',
    done: [],
    extra: []
};

const STEP_FOR_AGENTS: Record<Step, string> = {
    notes: 'Read the release notes',
    changelog: 'Write and commit the changelog',
    branch: 'Make the release branch',
    report: 'Publish the notes to Output',
    push: 'Push the release'
};

/** What an agent reads along a line. */
export function describeChecklist(checklist: Checklist): string {
    const line = (label: string, done: boolean) => `- [${done ? 'x' : ' '}] ${label}`;

    return [
        checklist.version === '' ? 'Checklist of a release without a version yet.' : `Checklist of release ${checklist.version}.`,
        ...STEPS.map((step) => line(STEP_FOR_AGENTS[step], checklist.done.includes(step))),
        ...checklist.extra.map((item) => line(item.label, item.done))
    ].join('\n');
}
