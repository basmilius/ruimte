import { mcpCallOf } from '@adecore/agents-react/chat';
import type { ChatState, ChatThreadItem } from '@adecore/agents-react/state';
import { RUIMTE_TOOL_LOOKS } from '@/chat/ruimte-command-look';
import { typedIn } from '@/computer/actions';
import { takesComputerTool } from '@/computer/tools';

type Thread = Pick<ChatState, 'structure' | 'order'>;

const SERVERS = RUIMTE_TOOL_LOOKS.map(({ server }) => server);
const NOTHING_TYPED: readonly string[] = [];

/* What an agent typed over a whole thread, and per Computer Use call how many of those texts came before it. */
interface TypedTexts {
    readonly texts: readonly string[];
    readonly before: ReadonlyMap<string, number>;
}

// An item is replaced when it changes, so a new one in a long thread has only itself read.
const byItem = new WeakMap<ChatThreadItem, readonly string[] | null>();
const byStructure = new WeakMap<Thread['structure'], { order: Thread['order']; typed: TypedTexts }>();

/* What one call typed, or null for anything but a Computer Use call. */
function typedByItem(item: ChatThreadItem): readonly string[] | null {
    if (item.kind !== 'tool') {
        return null;
    }

    const known = byItem.get(item);

    if (known !== undefined) {
        return known;
    }

    // Without its output, which can be a whole window and says nothing of what was typed.
    const call = mcpCallOf({ name: item.name, input: item.input, output: null }, SERVERS);
    const typed = call !== null && takesComputerTool(call.tool) ? typedIn(call.input) : null;
    byItem.set(item, typed);

    return typed;
}

function typedOver(items: Iterable<ChatThreadItem>): TypedTexts {
    const texts: string[] = [];
    const before = new Map<string, number>();

    for (const item of items) {
        const typed = typedByItem(item);

        if (typed !== null) {
            before.set(item.id, texts.length);
            texts.push(...typed);
        }
    }

    return { texts, before };
}

function textsBefore({ texts, before }: TypedTexts, callId: string | undefined): readonly string[] {
    const count = callId === undefined ? 0 : (before.get(callId) ?? 0);

    return count === 0 ? NOTHING_TYPED : texts.slice(0, count);
}

/* Per call of `items`, what was typed before it. */
export function typedBeforeIn(items: readonly ChatThreadItem[]): (callId: string | undefined) => readonly string[] {
    const typed = typedOver(items);

    return (callId) => textsBefore(typed, callId);
}

/*
 * What was typed in a thread before a call. The cards ask this on every write to the store, a streamed word included,
 * so the thread is walked once per structure, which such a word leaves as it was.
 */
export function typedBefore(thread: Thread | undefined, callId: string | undefined): readonly string[] {
    if (thread === undefined) {
        return NOTHING_TYPED;
    }

    let known = byStructure.get(thread.structure);

    if (known === undefined || known.order !== thread.order) {
        known = { order: thread.order, typed: typedOver(thread.order.flatMap((id) => thread.structure[id] ?? [])) };
        byStructure.set(thread.structure, known);
    }

    return textsBefore(known.typed, callId);
}
