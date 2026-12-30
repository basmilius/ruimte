import { isOpenableView, type ProjectShowViewEvent } from '@ruimte/contracts';
import { desktop } from '@/desktop/bridge';
import { projectSwitch } from '@/project/open';
import { callerName, showViewNotice } from '@/project/show-view';
import { showViewOnceThere } from '@/project/show-view-once';
import { showView } from '@/project/views';
import { canStandInCell, useDocument } from '@/state/document';
import { artifactIdOfKey, openArtifactTab, useFiles } from '@/state/files';
import { useProject } from '@/state/project';
import { leaveRoutines } from '@/state/routines-stage';
import { useSettings } from '@/state/settings';
import { backOffer, goOffer, showMoveToast } from '@/state/show-toast';
import { orNull } from '@/transport-api/transport';
import { watchPool } from '@/transport/pool-watch';
import { windowWorkspace } from '@/workspace/window';

function showInWorkspace(payload: ProjectShowViewEvent): void {
    const state = useDocument.getState();
    const view = state.views.find((candidate) => candidate.id === payload.viewId);
    if (!view || !isOpenableView(view)) {
        return;
    }
    // Every window of the project hears the event, and only the one that may show the view answers.
    if (!canStandInCell(state, payload.viewId)) {
        return;
    }
    const follow = useSettings.getState().agentsShowViews;
    const notice = showViewNotice({
        agent: callerName(state.views, payload.by),
        view: view.name ?? payload.viewId,
        follow,
        alreadyThere: state.activeViewId === payload.viewId
    });
    /* The grid moves first, so the way back is recorded against the grid as it stands after the move
       and a second `view_open` undoes the second one rather than the first. */
    const shown = notice.action === 'back' ? useDocument.getState().showView(payload.viewId) : null;
    /* One toast, so three views in a row leave the last on screen. An empty grid has nothing to go
       back to, so that one only reports. */
    showMoveToast(notice.message, notice.action === 'go' ? goOffer(payload.viewId) : shown === null ? null : backOffer(shown));
}

function onShowView(endpointId: string, payload: ProjectShowViewEvent): void {
    // The same project id may be open on another machine, so the machine has to match as well.
    if (windowWorkspace()?.connection.endpointId === endpointId && useProject.getState().current?.projectId === payload.projectId) {
        showInWorkspace(payload);
    }
}

/* The shell names no project with a view, and one this window kept as a tab in the back is still on its way to the screen. */
function onceSwitched(show: () => void): void {
    if (!projectSwitch.busy) {
        show();

        return;
    }

    const stop = projectSwitch.store.subscribe(({ kind }) => {
        if (kind === 'idle' || kind === 'failed') {
            stop();
        }

        if (kind === 'idle') {
            show();
        }
    });
}

async function showHandedArtifact(artifactId: string): Promise<void> {
    const workspace = windowWorkspace();

    if (workspace === null) {
        return;
    }

    const found = await orNull('artifact.get', workspace.connection.transport.request('artifact.get', { artifactId }));

    if (windowWorkspace() !== workspace) {
        return;
    }

    leaveRoutines();

    // Without an answer the tab still opens, and says itself what became of the artifact.
    const files = useFiles.getState();
    files.show(openArtifactTab(files, artifactId, found?.artifact.title ?? artifactId), useSettings.getState().filesTabLimit);
}

function showHanded(viewId: string): void {
    const artifactId = artifactIdOfKey(viewId);

    if (artifactId !== null) {
        void showHandedArtifact(artifactId);
    } else if (useDocument.getState().views.some((view) => view.id === viewId)) {
        showView(viewId);
    } else {
        showViewOnceThere(viewId);
    }
}

/*
 * `view_open` on any machine this client is holding a socket to. The daemon only sends it
 * to the clients that have that project open, and this side still checks it is about the project
 * on screen, since the socket may outlive a switch to another project.
 */
export function startShowViewWatch(): () => void {
    const stopLinks = watchPool((link, endpointId) => ({
        subscriptions: [link.on('project.showView', (payload) => onShowView(endpointId, payload))]
    }));
    // Another window of the app, raising this one for a view of the project it has: a new chat, for one.
    const stopShell = desktop()?.onShowView?.((viewId) => onceSwitched(() => showHanded(viewId))) ?? (() => undefined);
    return () => {
        stopLinks();
        stopShell();
    };
}
