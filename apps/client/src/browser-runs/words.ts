import type { TFunction } from 'i18next';
import type { RunLine, RunVerb } from '@/browser-runs/run';

type Words = TFunction<'browser-runs'>;

/* The verbs that say what they were aimed at. */
const AIMED = ['open', 'click', 'fill', 'select', 'hover', 'go', 'wait'] as const satisfies readonly RunVerb[];

/* Codes with words of their own; every other one only says that it did not work. */
const REASONS = [
    'not-found',
    'ambiguous',
    'hidden',
    'disabled',
    'moving',
    'outside',
    'covered',
    'timeout',
    'load-failed',
    'no-page',
    'declined',
    'ruimte-port',
    'crashed',
    'no-uploads',
    'no-option',
    'script-failed',
    'bad-step',
    'browsers-off',
    'too-many-sessions',
    'too-many-pages'
] as const;

const NAMES: Readonly<Record<string, string>> = { chrome: 'Chrome', firefox: 'Firefox', webkit: 'WebKit' };

/* `chrome@390x844` as a person reads it. */
export function pageLabel(id: string): string {
    const [browser = '', size] = id.split('@');
    const name = NAMES[browser] ?? browser;

    return size === undefined ? name : `${name} ${size.replace('x', '×')}`;
}

/* What one line reads as: what the browser does, did, or could not do and why. */
export function runLine(t: Words, { verb, object, state, code, page }: RunLine): string {
    if (verb === 'kept') {
        return t('steps.kept');
    }

    const tense = state === 'running' ? 'now' : state;
    const aimed = object === null ? undefined : AIMED.find((candidate) => candidate === verb);
    const words = aimed === undefined ? t(`steps.${verb}.${tense}`) : t(`steps.${aimed}.${tense}On`, { object });

    if (state !== 'failed') {
        return words;
    }

    const reason = `${words}. ${t(`reasons.${REASONS.find((known) => known === code) ?? 'other'}`)}`;

    return page === null ? reason : `${pageLabel(page)}: ${reason}`;
}
