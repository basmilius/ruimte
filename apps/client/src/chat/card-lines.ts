import { cardRunsOf } from '@adecore/agents-react/chat';
import type { ChatThreadItem } from '@adecore/agents-react/state';
import type { TFunction } from 'i18next';
import { readBrowserRun } from '@/browser-runs/run';
import { runLine } from '@/browser-runs/words';
import { typedBeforeIn } from '@/chat/computer-typed';
import { RUIMTE_TOOL_LOOKS } from '@/chat/ruimte-command-look';
import { runParts } from '@/chat/run-parts';
import { actionLine } from '@/computer/action-words';
import { computerActions } from '@/computer/actions';

export interface CardWords {
    computer: TFunction<'computer'>;
    browser: TFunction<'browser-runs'>;
}

/* What a card draws for each of its calls, by item id. A call is read with its whole run, which knows what an element is called and what a later call waited for. */
export function cardLines(items: readonly ChatThreadItem[], words: CardWords): ReadonlyMap<string, string> {
    const typedBefore = typedBeforeIn(items);

    return new Map(
        cardRunsOf(items, RUIMTE_TOOL_LOOKS)
            .flatMap(runParts)
            .flatMap(({ family, steps }): Array<[string, string]> => {
                if (family === 'computer') {
                    return computerActions(steps, typedBefore(steps[0]?.id)).map((action) => [action.id, actionLine(words.computer, action)]);
                }

                const { lines } = readBrowserRun(steps, []);

                // A call that only waited has no line, and an empty one keeps the search from its raw input.
                return steps
                    .filter((step) => step.kind === 'call')
                    .map((step) => [step.id, (lines.get(step.id) ?? []).map((line) => runLine(words.browser, line)).join('')]);
            })
    );
}
