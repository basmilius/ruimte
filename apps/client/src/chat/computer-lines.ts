import type { ToolRunStep } from '@adecore/agents-react';
import { mcpCallOf, todosOf } from '@adecore/agents-react/chat';
import type { ChatThreadItem } from '@adecore/agents-react/state';
import type { TFunction } from 'i18next';
import { actionLine } from '@/computer/action-words';
import { computerActions } from '@/computer/actions';
import { takesComputerTool } from '@/computer/tools';

function computerStep(item: ChatThreadItem): ToolRunStep | null {
    const call = item.kind === 'tool' && !item.parentToolUseId ? mcpCallOf(item, ['ruimte']) : null;

    return item.kind !== 'tool' || call === null || !takesComputerTool(call.tool)
        ? null
        : { kind: 'call', id: item.id, tool: call.tool, input: call.input, state: item.state, output: call.output, createdAt: item.createdAt };
}

/* What stands between two calls of one card without ending it. */
function staysInRun(item: ChatThreadItem): boolean {
    return item.kind === 'thinking' || item.kind === 'approval' || (item.kind === 'tool' && (Boolean(item.parentToolUseId) || todosOf(item) !== null));
}

/* The line a computer card draws for each of its calls, by item id. A call is read with its whole run, which knows what an element is called. */
export function computerLines(items: readonly ChatThreadItem[], t: TFunction<'computer'>): ReadonlyMap<string, string> {
    const lines = new Map<string, string>();
    let run: ToolRunStep[] = [];
    let turnId: string | null = null;

    const flush = (): void => {
        for (const action of computerActions(run)) {
            lines.set(action.id, actionLine(t, action));
        }

        run = [];
    };

    for (const item of items) {
        const step = computerStep(item);

        if (item.turnId !== turnId || (step === null && !staysInRun(item))) {
            flush();
            turnId = item.turnId;
        }

        if (step !== null) {
            run.push(step);
        }
    }

    flush();

    return lines;
}
