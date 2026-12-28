import { useProviders } from '@adecore/agents-react/state';
import type { Editor } from '@adecore/editor';
import { createHolder } from '@adecore/editor-react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { chooserChats, writableChats, type ChooserChat } from '@/chat-offer/chat-chooser';
import { offerToChat } from '@/chat-offer/selection-to-chat';
import { useGitSignal } from '@/controllers/git-watch';
import { focusChat } from '@/plan/plan-actions';
import { useProjectSource } from '@/project/project-source';
import { useEndpointId } from '@/state/current-endpoint';
import { chatWrittenTo, hiddenAgents } from '@/state/hidden-agents';
import { useProject } from '@/state/project';
import { useSettings } from '@/state/settings';
import { useGitRoot } from '@/surface/panels/use-git-root';
import { useTransport } from '@/workspace/context';
import type { AgentChanges, AgentChangesState } from './agent-changes';
import { mountAgentChanges } from './agent-changes-wiring';
import type { AgentReview } from './agent-review';

const NOT_DRAWN: AgentChangesState = { live: null, hover: null };
function noSubscription(): () => void {
    return () => undefined;
}

interface AgentChangesView extends AgentChangesState {
    /* For the card, which stays open while the pointer is in it. */
    holdCard(inside: boolean): void;
    /* The rows and the steps of Review mode; they hold nothing in the other modes. */
    review: AgentReview | null;
}

/*
 * Draws what agents wrote in the file of this editor, as far as Settings, Editor, AI asks: nothing when
 * agent changes are off, and no bars (but the chip and the cursor of a live turn) without attribution.
 */
export function useAgentChanges(editor: Editor | null, path: string, language: string | undefined): AgentChangesView {
    const transport = useTransport();
    const endpointId = useEndpointId();
    const projectId = useProject((s) => s.current?.projectId ?? null);
    const mode = useSettings((s) => s.aiAgentChanges);
    const attribution = useSettings((s) => s.aiAttribution);
    const root = useGitRoot(path);
    // A commit hands lines to git blame, which the daemon notices when it is asked again.
    const commits = useGitSignal(root ?? null);
    const [holder] = useState(() => createHolder<AgentChanges>());
    const [reviews] = useState(() => createHolder<AgentReview>());
    const source = useProjectSource();
    // What the review reads when it is asked, not when it is mounted: chats come and go and the folder may change.
    const folder = useProject((s) => s.current?.folder ?? null);
    const app = useRef({ chats: [] as ChooserChat[], folder, language: language ?? null });
    useEffect(() => {
        app.current = { chats: chooserChats(source.views, source.nodesOf), folder, language: language ?? null };
    }, [source, folder, language]);
    const providers = useProviders((s) => s.providers);
    const providersNow = useRef(providers);
    useEffect(() => {
        providersNow.current = providers;
    }, [providers]);

    useEffect(() => {
        if (editor === null || projectId === null) {
            return;
        }
        const mounted = mountAgentChanges(editor, transport, { endpointId, projectId, path }, () => providersNow.current, {
            offer: offerToChat,
            // After a comment, so the chat whose draft got it comes into view.
            focusChat: (chatId) => focusChat(chatWrittenTo(chatId, hiddenAgents())),
            chatExists: (chatId) => writableChats(app.current.chats, hiddenAgents()).some((chat) => chat.id === chatId),
            language: () => app.current.language,
            folder: () => app.current.folder
        });
        holder.set(mounted.changes);
        reviews.set(mounted.review);
        return () => {
            mounted.unmount();
            reviews.set(null);
            holder.set(null);
        };
    }, [editor, transport, endpointId, projectId, path, holder, reviews]);

    const changes = useSyncExternalStore(holder.subscribe, holder.get);

    useEffect(() => {
        changes?.configure({ mode, attribution });
    }, [changes, mode, attribution]);

    useEffect(() => {
        changes?.refresh();
    }, [changes, commits]);

    const review = useSyncExternalStore(reviews.subscribe, reviews.get);
    const state = useSyncExternalStore(
        (listener) => changes?.subscribe(listener) ?? noSubscription(),
        () => changes?.getState() ?? NOT_DRAWN
    );
    return { ...state, review, holdCard: (inside: boolean) => changes?.holdCard(inside) };
}
