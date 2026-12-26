import { messageOf } from '@adecore/ui';
import i18next from 'i18next';
import { useToasts } from '@/state/toasts';
import { nextVoiceTimelineOrder, useVoice, type VoiceAction, type VoiceActionKind } from '@/voice/state';

const undo = new Map<string, () => Promise<void>>();

/* `undoAction` rejects with the reason when the action can no longer be taken back. */
export function addVoiceAction(kind: VoiceActionKind, label: string, detail: string, undoAction?: () => Promise<void>): void {
    const action: VoiceAction = {
        id: crypto.randomUUID(),
        order: nextVoiceTimelineOrder(),
        kind,
        status: 'completed',
        label,
        detail,
        undoable: undoAction !== undefined
    };

    if (undoAction) {
        undo.set(action.id, undoAction);
    }

    useVoice.setState((state) => ({ actions: [...state.actions, action] }));
}

function patchAction(id: string, patch: Partial<VoiceAction>): void {
    useVoice.setState((state) => ({
        actions: state.actions.map((action) => (action.id === id ? { ...action, ...patch } : action))
    }));
}

/* Leaves the row as done when the undo is refused; a refused one cannot be tried again, since the action spent its one undo. */
export async function undoVoiceAction(id: string): Promise<void> {
    const run = undo.get(id);

    if (!run) {
        return;
    }

    undo.delete(id);
    patchAction(id, { undoable: false });

    try {
        await run();
        patchAction(id, { status: 'undone' });
    } catch (error: unknown) {
        useToasts.getState().show({ kind: 'error', title: i18next.t('voice:actions.undoFailed'), description: messageOf(error) });
    }
}

/* The last one first and one after the other, since an undo is only good while its action is the newest on its canvas. */
export async function undoVoiceActions(ids: readonly string[]): Promise<void> {
    for (const id of ids.toReversed()) {
        await undoVoiceAction(id);
    }
}

/* Drops every undo, for a new conversation or another project. */
export function forgetVoiceUndos(): void {
    undo.clear();
    useVoice.setState((state) => ({ actions: state.actions.map((action) => ({ ...action, undoable: false })) }));
}
