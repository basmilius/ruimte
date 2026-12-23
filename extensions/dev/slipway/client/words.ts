import type { Outcome, Reason } from '../server';

export type Say = (key: string, values?: Record<string, string | number>) => string;

const REASONS: Record<Reason, string> = {
    machine: 'refused.machine',
    detached: 'refused.detached',
    'branch-exists': 'refused.branchExists',
    'changelog-changed': 'refused.changelogChanged',
    'changelog-outside': 'refused.changelogOutside',
    hook: 'refused.hook',
    'nothing-new': 'refused.nothingNew',
    'others-staged': 'refused.othersStaged',
    'too-many-changes': 'refused.tooManyChanges'
};

export function whyNot(t: Say, refused: Extract<Outcome<unknown>, { done: false }>): string {
    return t(REASONS[refused.reason], { detail: refused.detail });
}
