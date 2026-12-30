import { ChatHostProvider } from '@adecore/agents-react';
import { ErrorBoundary, Workspace as CoreWorkspace, prefetcher } from '@adecore/ui';
import i18next from 'i18next';
import { useEffect, useState } from 'react';
import { WebviewParking } from '@/browser/WebviewParking';
import { WORKSPACE_CHAT_HOST } from '@/chat/workspace-host';
import { SlotRow } from '@/extensions/SlotSurfaces';
import { useServerPrompts } from '@/language/use-server-prompts';
import { MachineLostScreen } from '@/machine-ui/MachineLostScreen';
import { useMachineLost } from '@/machine-ui/use-machine-lost';
import { PlanPanel } from '@/plan/PlanPanel';
import { ProjectBanner } from '@/project/ProjectBanner';
import { ProjectSwitchScreen } from '@/project/ProjectSwitchScreen';
import { workspaceDialogs } from '@/registry/dialogs';
import { workspaceEffects } from '@/registry/workspace-effects';
import { RenderStage } from '@/render/stage';
import { useGlow } from '@/shell/glow';
import { Panel } from '@/shell/Panel';
import { ShellRail } from '@/shell/ShellRail';
import { TopRow } from '@/shell/TopRow';
import { ViewHost } from '@/shell/ViewHost';
import { useWorkspaceShortcuts } from '@/shell/workspace-shortcuts';
import { Sidebar } from '@/sidebar/Sidebar';
import { isScratchProject, shownFolderOf, useProject } from '@/state/project';
import { setProjectAccent, useSettings } from '@/state/settings';
import { useShownPanel, useUi } from '@/state/ui';
import { auxWindowId } from '@/state/window-target';
import { CellOverlayLayer } from '@/surface/CellOverlay';
import { FileToolbarSlotProvider } from '@/surface/panels/file-toolbar-slot';
import { FLOATING_FAILURE, failed } from '@/surface/surface-failure';
import { workspaceShown } from '@/telemetry/workspace-load';
import { startBytesWorker } from '@/transport/bytes-worker-host';
import { useRemoteHolds } from '@/transport/remote-holds';
import { AuxTopRow } from '@/view-windows/AuxTopRow';
import { VoiceOverlay } from '@/voice/VoiceOverlay';
import { ConnectionProvider } from '@/workspace/ConnectionProvider';
import type { Workspace } from '@/workspace/connections';
import { useWindow } from '@/workspace/window';

startBytesWorker();

/*
 * The project on screen, with the daemon it lives on under it. Everything inside reads its machine
 * from here instead of from "the active endpoint", which a switch moves before the project follows.
 */
export function WorkspaceShell({ workspace }: { workspace: Workspace }) {
    /* Once for the whole project rather than once per cell, since a grid draws up to nine canvases. */
    useWorkspaceShortcuts();
    const dialogs = workspaceDialogs.useAll();
    useRemoteHolds(workspace.connection.endpointId);
    useServerPrompts(workspace.connection.transport);
    /* The window's toolbar is where a file view puts its controls, and the body that draws them sits
       under the same column, so the element they portal into is held here. */
    const [fileToolbarHost, setFileToolbarHost] = useState<HTMLElement | null>(null);
    const layout = useSettings((state) => state.panelLayout);
    const sidebarOpen = useUi((state) => state.sidebarOpen);
    const planOpen = useUi((state) => state.planOpen);
    const panelOpen = useShownPanel().open;
    const lost = useMachineLost();
    const frozen = useWindow((state) => state.frozen);
    /* An auxiliary window draws the grid alone. The lists, panels and banners of the project stay in the window that has it. */
    const aux = auxWindowId() !== null;

    useEffect(() => {
        void prefetcher.prefetchEverything();
    }, []);
    // Per workspace, since a switch to another project keeps this shell mounted.
    useEffect(() => {
        workspaceShown();
    }, [workspace]);
    const effects = workspaceEffects.useAll();
    useEffect(() => {
        const stops = effects.map((effect) => effect.mounted?.());

        return () => {
            for (const stop of stops) {
                stop?.();
            }
        };
    }, [effects]);
    const folder = useProject((state) => shownFolderOf(state.current));
    useEffect(() => {
        for (const effect of effects) {
            effect.folderChanged?.(folder);
        }
    }, [effects, folder]);
    /* The accent follows the project on screen while the setting is on. The start screen has no workspace, so it keeps the chosen accent without asking. */
    const projectColor = useProject((state) => state.current?.color ?? null);
    useEffect(() => {
        setProjectAccent(projectColor);
    }, [projectColor]);
    useEffect(() => () => setProjectAccent(null), []);
    const scratch = useProject((state) => isScratchProject(state.current));
    // A project without a color, which a project file may also hold as an empty one, glows in the accent.
    const light = useGlow(scratch ? null : projectColor || 'var(--accent)');

    return (
        <ChatHostProvider host={WORKSPACE_CHAT_HOST}>
            <ConnectionProvider connection={workspace.connection}>
                <FileToolbarSlotProvider value={{ host: fileToolbarHost, mount: setFileToolbarHost }}>
                    <CoreWorkspace
                        // Under the lost screen nothing may be reached by a key either, since it would act on a machine that is gone.
                        render={<main inert={lost} />}
                        className="workspace"
                        layout={layout}
                        sidebarWidth="auto"
                        sidebarPlacement="outside"
                        sidebarOpen={sidebarOpen}
                        sidebar={
                            !aux && (
                                <ErrorBoundary label={i18next.t('common:state.sidebarFailed')} className="h-full w-[248px] shrink-0">
                                    <Sidebar />
                                </ErrorBoundary>
                            )
                        }
                        toolbar={
                            aux && (
                                <ErrorBoundary label={failed('toolbar')} resetKeys={[workspace]} compact className="shrink-0">
                                    <AuxTopRow />
                                </ErrorBoundary>
                            )
                        }
                        rails={
                            aux
                                ? undefined
                                : {
                                      top: (
                                          <ErrorBoundary label={failed('toolbar')} resetKeys={[workspace]} compact className="shrink-0">
                                              <TopRow />
                                          </ErrorBoundary>
                                      ),
                                      right: (
                                          <ErrorBoundary label={failed('toolbar')} resetKeys={[workspace]} compact className="w-12 shrink-0">
                                              <ShellRail />
                                          </ErrorBoundary>
                                      )
                                  }
                        }
                        {...light}
                        sidePanelWidth="auto"
                        sidePanelOpen={planOpen || panelOpen}
                        sidePanel={
                            !aux && (
                                <>
                                    <PlanPanel />
                                    <Panel />
                                </>
                            )
                        }
                    >
                        {/* The toolbar and the switch screen stay in reach, since a person may still pick another project or go back. */}
                        <div className="contents" inert={frozen}>
                            <ViewHost />
                        </div>
                        <ErrorBoundary label={failed('pages')} resetKeys={[workspace]} compact className={FLOATING_FAILURE}>
                            <WebviewParking />
                        </ErrorBoundary>
                        {/* The chrome of a cell, over the pages a cell cannot draw over itself. */}
                        <ErrorBoundary label={failed('cellChrome')} resetKeys={[workspace]} compact className={FLOATING_FAILURE}>
                            <CellOverlayLayer />
                        </ErrorBoundary>
                        {/* After the parked pages, which carry no z-index of their own and would otherwise draw over this screen. */}
                        <ErrorBoundary label={failed('projectSwitch')} resetKeys={[workspace]} className="absolute inset-0 z-10">
                            <ProjectSwitchScreen />
                        </ErrorBoundary>
                        {!aux && (
                            <ErrorBoundary label={failed('projectBanner')} resetKeys={[workspace]} compact className={FLOATING_FAILURE}>
                                <ProjectBanner />
                                <SlotRow
                                    place="projectBanner"
                                    context={{}}
                                    words
                                    wrap={(row) => <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-3 py-1.5">{row}</div>}
                                />
                            </ErrorBoundary>
                        )}
                    </CoreWorkspace>
                </FileToolbarSlotProvider>
                <ErrorBoundary label={failed('machine')} resetKeys={[workspace]} className="fixed inset-0 z-40">
                    <MachineLostScreen />
                </ErrorBoundary>
                {!aux && <VoiceOverlay />}
                {/* Out of view, where an export draws with every provider of this workspace. */}
                <RenderStage />
                {/* About the project that is open, so they belong to its workspace and not to the shell. */}
                {dialogs.map((dialog) =>
                    dialog.surface === null ? (
                        <dialog.component key={dialog.id} />
                    ) : (
                        <ErrorBoundary key={dialog.id} label={failed(dialog.surface)} resetKeys={[workspace]} compact className={FLOATING_FAILURE}>
                            <dialog.component />
                        </ErrorBoundary>
                    )
                )}
            </ConnectionProvider>
        </ChatHostProvider>
    );
}
