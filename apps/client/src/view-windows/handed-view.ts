import type { ChatUiLinkReading } from '@ruimte/contracts';
import { desktop } from '@/desktop/bridge';
import { openArtifact } from '@/output/open';
import { isOpenHere, openProject, projectSwitch } from '@/project/open';
import { revealSidebarTarget, showInChat } from '@/project/sidebar-navigation';
import { useDesignChat } from '@/state/design-chat';
import { useDocument } from '@/state/document';
import { artifactIdOfKey } from '@/state/files';
import { designChatOfKey, dropHandedView, holdHandedView, isUiLinkKey, uiLinkOfKey, useHandedView, type HandedView } from '@/state/handed-view';
import { splitKey } from '@/state/keys';
import { currentProjectKey, useProject } from '@/state/project';
import { leaveRoutines, useRoutinesStage } from '@/state/routines-stage';
import { machineTransport } from '@/transport';
import { fireAndForget, orNull } from '@/transport-api/transport';
import { canMoveViews } from './messages';

/* The artifact whose title is on its way. */
let asked: HandedView | null = null;

async function showArtifact(held: HandedView, artifactId: string): Promise<void> {
    if (asked === held) {
        return;
    }

    asked = held;
    const found = await orNull('artifact.get', machineTransport(splitKey(held.project).endpointId).request('artifact.get', { artifactId }));

    if (useHandedView.getState().held !== held) {
        return;
    }

    dropHandedView();
    leaveRoutines();
    // Without an answer the tab still opens, and says itself what became of the artifact.
    openArtifact(artifactId, found?.artifact.title ?? artifactId);
}

/* Loaded with the first link, since the start screen loads this module and has no use for the dialogs a link may open. */
async function showLink(endpointId: string, link: ChatUiLinkReading): Promise<void> {
    const { openUiLink } = await import('@/chat/ui-links');
    openUiLink(endpointId, link);
}

/* Shows the held view as a click on its row would, once this window knows where the views of its project stand. */
function showHeld(): void {
    const { held, settled } = useHandedView.getState();

    if (held === null) {
        return;
    }

    if (currentProjectKey() !== held.project) {
        dropHandedView();

        return;
    }

    const { loading, merging, views } = useDocument.getState();

    if (loading || merging || (canMoveViews() && settled !== held.project)) {
        return;
    }

    const { project, viewId } = held;
    const { endpointId, id: projectId } = splitKey(project);
    const isView = (id: string): boolean => views.some((view) => view.id === id);
    const artifactId = artifactIdOfKey(viewId);
    const designChat = designChatOfKey(viewId);

    // First, since a project file written by hand may name a view like one of the keys below.
    if (isView(viewId)) {
        dropHandedView();
        showInChat(endpointId, viewId, []);
        revealSidebarTarget({ endpointId, projectId, viewId });
    } else if (artifactId !== null) {
        void showArtifact(held, artifactId);
    } else if (isUiLinkKey(viewId)) {
        const link = uiLinkOfKey(viewId);
        dropHandedView();

        if (link !== null) {
            leaveRoutines();
            void fireAndForget('ui-links', showLink(endpointId, { ...link, projectId }));
        }
    } else if (designChat !== null && isView(designChat.viewId)) {
        dropHandedView();
        useDesignChat.getState().pick(designChat.viewId, designChat.chatId);
        showInChat(endpointId, designChat.chatId, []);
        revealSidebarTarget({ endpointId, projectId, viewId: designChat.viewId });
    }
}

/* A shell from before it named the project means the one on screen. */
async function receive(viewId: string, project = currentProjectKey()): Promise<void> {
    dropHandedView();

    if (project === null) {
        return;
    }

    const { endpointId, id } = splitKey(project);

    // A project this window kept as a tab in the back comes to the screen first. A switch that did not get there takes the view with it.
    if (projectSwitch.busy || !isOpenHere(endpointId, id)) {
        if ((await openProject(endpointId, id)) !== 'done' || !isOpenHere(endpointId, id)) {
            return;
        }
    }

    holdHandedView({ project, viewId });
}

/* What another window hands to this one: a view of a project this one has, one at a time. */
export function startHandedView(): () => void {
    const stops = [
        useHandedView.subscribe(showHeld),
        useProject.subscribe(showHeld),
        useDocument.subscribe((state, before) => {
            const { held, settled } = useHandedView.getState();

            // Until the windows are known this grid lets go of views by itself, and a merge may take the one in front.
            if (held !== null && settled === held.project && !state.merging && !before.merging && state.activeViewId !== before.activeViewId) {
                dropHandedView();
            } else {
                showHeld();
            }
        }),
        useRoutinesStage.subscribe((state, before) => {
            if (state.open && !before.open) {
                dropHandedView();
            }
        }),
        desktop()?.onShowView?.((viewId, project) => void receive(viewId, project))
    ];
    showHeld();

    return () => {
        for (const stop of stops) {
            stop?.();
        }

        dropHandedView();
    };
}
