import type { HostChange, HostCheck, HostThread } from '@ruimte/contracts';
import i18next from 'i18next';
import { linesLabel, oneLine, outsideBlock } from '@/chat-offer/outside-text';
import { offerSelection } from '@/chat-offer/selection-to-chat';

// A check name stands in the line above the fence, so whoever named it gets no room for more than a name.
const NAME_MAX = 100;

interface Point {
    readonly x: number;
    readonly y: number;
}

/* Where a review comment is, as a person and an agent read it. */
export function threadPlace({ path, line }: Pick<HostThread, 'path' | 'line'>): string {
    return line === null ? path : `${path}:${line}`;
}

/* A check that failed, with the end of its log. A pull request is no node, so a new chat works in the folder of its branch. */
export function offerFailedCheck(cwd: string, number: number, check: HostCheck, log: string, at: Point): void {
    const name = oneLine(check.name).slice(0, NAME_MAX);
    const silent = log.trim() === '';
    const lines = silent ? i18next.t('panels:git.pullRequest.toChat.noLog') : linesLabel(log);
    const origin = i18next.t('panels:git.pullRequest.toChat.check', { name, number: String(number), lines });

    offerSelection(
        {
            block: silent ? origin : outsideBlock(`${origin} ${i18next.t('panels:git.pullRequest.toChat.outside')}`, log, 'end'),
            label: i18next.t('panels:git.pullRequest.toChat.checkLabel', { name }),
            source: { folder: cwd }
        },
        at
    );
}

/* Review comments nobody resolved. The paths come from the pull request too, so they stay inside the fence. */
export function offerThreads(cwd: string, { number }: Pick<HostChange, 'number'>, threads: readonly HostThread[], at: Point): void {
    const text = threads
        .map((thread) => [threadPlace(thread), ...thread.comments.map(({ author, body }) => `${author}: ${body.trim()}`)].join('\n'))
        .join('\n\n');
    const origin = i18next.t('panels:git.pullRequest.toChat.comments', { count: threads.length, number: String(number) });

    offerSelection(
        {
            block: outsideBlock(`${origin} ${i18next.t('panels:git.pullRequest.toChat.outside')}`, text, 'start'),
            label: i18next.t('panels:git.pullRequest.toChat.commentsLabel', { count: threads.length, number: String(number) }),
            source: { folder: cwd }
        },
        at
    );
}
