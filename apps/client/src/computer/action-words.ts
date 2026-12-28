import type { TFunction } from 'i18next';
import type { ComputerAction } from '@/computer/actions';
import type { ComputerVerb } from '@/computer/tools';

type Words = TFunction<'computer'>;

/* The verbs that say what they were aimed at. */
const AIMED = ['open', 'click', 'type', 'key', 'setValue', 'drag', 'menu', 'read'] as const satisfies readonly ComputerVerb[];

/* Refusals with words of their own; every other one only says that it did not work. */
const REASONS = [
    'awaiting-approval',
    'busy',
    'paused',
    'taken-over',
    'stopped',
    'stale-state',
    'desktop-unavailable',
    'desktop-changed',
    'timeout',
    'declined',
    'needs-front',
    'terminal',
    'unknown-app',
    'app-refused'
] as const;

/* What one action reads as: what it does while it runs, what it did, or what it could not do and why. */
export function actionLine(t: Words, { verb, object, state, code }: ComputerAction): string {
    const tense = state === 'running' ? 'now' : state === 'done' ? 'done' : 'failed';
    const aimed = object === null ? undefined : AIMED.find((candidate) => candidate === verb);
    const words = aimed === undefined ? t(`card.actions.${verb}.${tense}`) : t(`card.actions.${aimed}.${tense}On`, { object });

    return tense === 'failed' ? `${words}. ${t(`card.reasons.${REASONS.find((reason) => reason === code) ?? 'other'}`)}` : words;
}
