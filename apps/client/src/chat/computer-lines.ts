import { cardRunsOf } from '@adecore/agents-react/chat';
import type { ChatThreadItem } from '@adecore/agents-react/state';
import type { TFunction } from 'i18next';
import { typedBeforeIn } from '@/chat/computer-typed';
import { RUIMTE_TOOL_LOOKS } from '@/chat/ruimte-command-look';
import { actionLine } from '@/computer/action-words';
import { computerActions } from '@/computer/actions';

/* The line a computer card draws for each of its calls, by item id. A call is read with its whole run, which knows what an element is called. */
export function computerLines(items: readonly ChatThreadItem[], t: TFunction<'computer'>): ReadonlyMap<string, string> {
    const typedBefore = typedBeforeIn(items);

    return new Map(
        cardRunsOf(items, RUIMTE_TOOL_LOOKS).flatMap((run) => computerActions(run, typedBefore(run[0]?.id)).map((action) => [action.id, actionLine(t, action)]))
    );
}
