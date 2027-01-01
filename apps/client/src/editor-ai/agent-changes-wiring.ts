import { useChats } from '@adecore/agents-react/state';
import type { Editor } from '@adecore/editor';
import { joinReviewGroup } from '@adecore/editor-react';
import { storedPathOf, type ProviderInfo } from '@ruimte/contracts';
import { endpointKey } from '@/state/keys';
import { type TextDraft, useTextDrafts } from '@/state/text-drafts';
import type { Transport } from '@/transport-api/transport';
import { AgentChanges } from './agent-changes';
import { AgentReview, type ReviewSource } from './agent-review';
import type { EditorFile } from './conflict-wiring';
import { providerNameOf } from './use-chat-identity';

/* What a review needs of the app around it; the machine and the label of the file are the wiring's. */
type AgentReviewApp = Pick<ReviewSource, 'offer' | 'focusChat' | 'chatExists' | 'language'> & {
    /* The open project's folder, which a chat reads the file relative to. */
    folder(): string | null;
};

function reviewSourceOf(transport: Pick<Transport, 'request'>, file: EditorFile, app: AgentReviewApp): ReviewSource {
    return {
        mark: async (runIds, state) => {
            await transport.request('provenance.review', { projectId: file.projectId, path: file.path, runIds: [...runIds], state });
        },
        offer: app.offer,
        focusChat: app.focusChat,
        chatExists: app.chatExists,
        label: () => storedPathOf(app.folder(), file.path),
        language: app.language
    };
}

/*
 * An `AgentChanges` for the file of an editor, fed by the daemon: it asks `provenance.read`, hears
 * `provenance.changed` for this file and asks again whenever the draft's text on disk moves on. An
 * `AgentReview` puts the rows of Review mode on the runs it draws. `unmount` ends it all and clears what
 * it drew.
 */
export function mountAgentChanges(
    editor: Editor,
    transport: Pick<Transport, 'request' | 'on'>,
    file: EditorFile,
    providers: () => readonly ProviderInfo[],
    app: AgentReviewApp
): { changes: AgentChanges; review: AgentReview; unmount(): void } {
    const key = endpointKey(file.endpointId, file.path);
    const changes = new AgentChanges(editor, {
        read: () => transport.request('provenance.read', { projectId: file.projectId, path: file.path }),
        disk: () => {
            const draft = useTextDrafts.getState().rows[key];
            return draft === undefined ? null : (draft.incoming ?? { text: draft.disk, mtime: draft.mtime });
        },
        nameOf: (provider) => providerNameOf(providers(), provider),
        activeTurn: (chatId) => useChats.getState().statusByKey[endpointKey(file.endpointId, chatId)]?.info.activeTurnId
    });
    // The list of chats is asked again on every fresh socket, so a turn that ended while it was gone shows here.
    const stopChats = useChats.subscribe((state, previous) => {
        if (state.statusByKey !== previous.statusByKey) {
            changes.chatsChanged();
        }
    });
    // One review per file and window: every editor on the file answers through the same group.
    const membership = joinReviewGroup(key);
    const review = new AgentReview(editor, changes, reviewSourceOf(transport, file, app), membership.group);
    const stopEvents = transport.on('provenance.changed', (event) => {
        if (event.projectId === file.projectId && event.path === file.path) {
            changes.changed(event);
        }
    });
    const diskOf = (row: TextDraft | undefined): number | undefined => (row?.incoming ?? row)?.mtime;
    let mtime = diskOf(useTextDrafts.getState().rows[key]);
    const stopDrafts = useTextDrafts.subscribe((state) => {
        const next = diskOf(state.rows[key]);
        if (next !== mtime) {
            mtime = next;
            changes.refresh();
        }
    });
    return {
        changes,
        review,
        unmount: () => {
            stopEvents();
            stopChats();
            stopDrafts();
            review.dispose();
            membership.leave();
            changes.dispose();
        }
    };
}
