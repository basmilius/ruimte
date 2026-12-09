import { useChats } from '@adecore/agents-react/state';
import { RuntimeModeSchema, type AgentKind, type ModelSelection, type RuntimeMode } from '@ruimte/contracts';
import { perform } from '@/action-port/perform';
import { endpointKey } from '@/state/keys';
import { fireAndForget } from '@/transport-api/transport';

/* What a new chat opens with in place of the defaults of the settings, which it leaves alone. */
export interface ChatOpening {
    readonly runtimeMode?: RuntimeMode;
    readonly model?: { readonly provider: AgentKind; readonly selection: ModelSelection };
}

interface OpenedChat {
    readonly provider: AgentKind;
    readonly selection: ModelSelection;

    // As the machine reports it, possibly a mode of a newer machine, which is only compared here.
    readonly runtimeMode: string;
}

/* What a chat made a moment ago opens with, until its body opened it. */
const pending = new Map<string, ChatOpening>();

/* A mode a machine reported, when this version knows it; one of a newer machine is never passed on as another. */
export function knownRuntimeMode(word: string): RuntimeMode | undefined {
    const known = RuntimeModeSchema.safeParse(word);

    return known.success ? known.data : undefined;
}

/*
 * Has a new chat open with this model or mode as its own. The chat may already have opened by the
 * time its maker knows its id, so an open one is configured instead.
 */
export function openChatWith(endpointId: string, chatId: string, opening: ChatOpening): void {
    const key = endpointKey(endpointId, chatId);
    const info = useChats.getState().statusByKey[key]?.info;

    if (info === undefined) {
        pending.set(key, { ...pending.get(key), ...opening });

        return;
    }

    apply(chatId, info, opening);
}

export function peekOpening(endpointId: string, chatId: string): ChatOpening | undefined {
    return pending.get(endpointKey(endpointId, chatId));
}

/* Called once the chat opened, for an opening that arrived while it was opening. */
export function settleOpening(endpointId: string, chatId: string): void {
    const key = endpointKey(endpointId, chatId);
    const wanted = pending.get(key);
    const info = useChats.getState().statusByKey[key]?.info;

    if (wanted === undefined || info === undefined) {
        return;
    }

    pending.delete(key);
    apply(chatId, info, wanted);
}

function apply(chatId: string, current: OpenedChat, wanted: ChatOpening): void {
    const { model, runtimeMode } = wanted;
    const otherProvider = model !== undefined && model.provider !== current.provider;
    const selection = model !== undefined && !otherProvider && !sameSelection(model.selection, current.selection) ? model.selection : undefined;
    const mode = runtimeMode !== undefined && runtimeMode !== current.runtimeMode ? runtimeMode : undefined;

    // A chat that opened on another CLI moves first, so the mode lands on the chat it ends up as.
    const moved = otherProvider
        ? perform('chat.setProvider', { chatId, provider: model.provider, model: null, selection: model.selection }).then(() => undefined)
        : Promise.resolve();

    if (selection === undefined && mode === undefined) {
        void fireAndForget('chat.setProvider', moved);

        return;
    }

    const configured = moved.then(() =>
        perform('chat.configure', {
            chatId,
            model: null,
            option: null,
            ...(selection === undefined ? {} : { selection }),
            ...(mode === undefined ? {} : { runtimeMode: mode })
        })
    );

    void fireAndForget('chat.configure', configured);
}

function sameSelection(first: ModelSelection, second: ModelSelection): boolean {
    const firstOptions = Object.entries(first.options);

    return (
        first.model === second.model &&
        firstOptions.length === Object.keys(second.options).length &&
        firstOptions.every(([key, value]) => second.options[key] === value)
    );
}
