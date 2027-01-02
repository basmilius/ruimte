import type { ChatUiLinkReading } from '@ruimte/contracts';
import { visitWait } from '@/attention/next-waiting';
import { desktop } from '@/desktop/bridge';
import { openArtifact } from '@/output/open';
import { isOpenHere, openProject, projectSwitch } from '@/project/open';
import { revealSidebarTarget, showInChat } from '@/project/sidebar-navigation';
import { designChatInFront, showView } from '@/project/views';
import { useDocument } from '@/state/document';
import { artifactIdOfKey } from '@/state/files';
import { dropHandedView, holdHandedView, isUiLinkKey, uiLinkOfKey, useHandedView, waitOfKey, type HandedView } from '@/state/handed-view';
import { splitKey } from '@/state/keys';
import { currentProjectKey, useProject } from '@/state/project';
import { closeRoutineCard, useRoutinesPanel } from '@/state/routines-panel';
import { isElsewhere } from '@/state/view-homes';
import { bringPromptToFront } from '@/surface/canvas/prompt-stack';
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
    closeRoutineCard();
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

    const { project, viewId: key } = held;
    const { endpointId, id: projectId } = splitKey(project);
    const isView = (id: string): boolean => views.some((view) => view.id === id);
    // An exact id goes first, since a project file written by hand may name a view like one of the keys.
    const wait = isView(key) ? null : waitOfKey(key);
    const viewId = wait?.viewId ?? key;
    const artifactId = artifactIdOfKey(key);

    if (isView(viewId)) {
        dropHandedView();
        showInChat(endpointId, wait?.nodeId ?? viewId, []);

        if (wait !== null) {
            designChatInFront(wait.nodeId);
            visitWait(endpointId, projectId, wait);
        }

        if (wait !== null && isElsewhere(viewId)) {
            showView(viewId, { nodeId: wait.nodeId });
        } else {
            revealSidebarTarget({ endpointId, projectId, viewId });

            if (wait !== null) {
                bringPromptToFront(wait.nodeId);
            }
        }
    } else if (artifactId !== null) {
        void showArtifact(held, artifactId);
    } else if (isUiLinkKey(key)) {
        const link = uiLinkOfKey(key);
        dropHandedView();

        if (link !== null) {
            closeRoutineCard();
            void fireAndForget('ui-links', showLink(endpointId, { ...link, projectId }));
        }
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
        // A routine a person opens while the view is on its way stays in front.
        useRoutinesPanel.subscribe((state, before) => {
            if (state.card !== null && state.card !== before.card) {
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
