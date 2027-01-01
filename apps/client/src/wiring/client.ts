import { onLazyOpenError, prefetcher, syncAnimations } from '@adecore/ui';
import { onClientActionLoadError } from '@/action-port/client-action-loader';
import { startBreakReminder } from '@/attention/break-reminder';
import { startAgentNotifications } from '@/attention/notifications';
import { startBrowserRunWatch } from '@/browser-runs/watch';
import { startPageHolds } from '@/browser/page-hold';
import { startCaptureControls } from '@/capture/controls';
import { startProjectList } from '@/clients/project/list';
import { exposeTerminalTestHooks } from '@/clients/terminal/registry';
import { startComputerWatch } from '@/computer/watch';
import { startAgentIntegrationsPrompt } from '@/controllers/agent-integrations';
import { startKeepAwakeMove } from '@/controllers/keep-awake';
import { startLastSeen } from '@/controllers/last-seen-watch';
import { startRemoteStatusWatch } from '@/controllers/remote-status';
import { connectPlatform, connectWindowControls, desktop } from '@/desktop/bridge';
import { startDeviceOperatedWatch } from '@/devices/operated';
import { connectFormat } from '@/format/source';
import { startLaunchApprovalWatch } from '@/launches/approval-watch';
import { onboardingDialog } from '@/onboarding/dialog';
import { startOnboarding } from '@/onboarding/open';
import { startPlanPanelWatch } from '@/plan/plan-panel-watch';
import { startProcessWarnings } from '@/processes/watch';
import { startAgentProjectWatch } from '@/project/agent-project-watch';
import { bootWindow } from '@/project/open';
import { startShowViewWatch } from '@/project/show-view-watch';
import { startWindowClosing } from '@/project/window-closing';
import { startWindowTabs } from '@/project/window-tabs';
import { startMergeProposalWatch } from '@/proposals/merge-watch';
import { startTunnelProposalWatch } from '@/proposals/tunnel-watch';
import { startProposalWatch } from '@/proposals/watch';
import { startPulsarAccount } from '@/pulsar/account';
import { startLinkRequest } from '@/pulsar/link-request';
import { startRoutineWatch } from '@/routines/routine-list';
import { startSecretWatch } from '@/secrets/watch';
import { startSharedStorage } from '@/shared-storage';
import { watchDesktopUsage } from '@/shell/command-usage';
import { reloadOnStaleChunk } from '@/stale-chunks';
import { startAttentionWatch } from '@/state/attention';
import { startNodeActivityTouches } from '@/state/node-activity';
import { usePalette } from '@/state/palette';
import { startSnoozeClock } from '@/state/snooze';
import { useTheme } from '@/state/theme';
import { startWaitingSinceWatch } from '@/state/waiting';
import { IS_STATION } from '@/station';
import { refuseStrayDrops } from '@/surface/canvas/drop';
import { startTaskWatch } from '@/tasks/watch';
import { startTelemetry } from '@/telemetry/report';
import { forgetNetwork, pool } from '@/transport';
import { startPing } from '@/transport/ping';
import { startProviderDetection } from '@/transport/provider-detection';
import { startStartupReport } from '@/transport/startup-report';
import { startWakeReconnect } from '@/transport/wake';
import { startConsentWatch } from '@/tunnels/consent-watch';
import { startHandedView } from '@/view-windows/handed-view';
import { configureClient } from '@/wiring/client-config';
import { installClientHooks } from '@/wiring/client-hooks';
import { startAutoRegistration } from '@/workspace/auto-register-watch';
import { startConnections } from '@/workspace/connections';
import { startRemovalWatch } from '@/workspace/removal-watch';
import { startServerInfo } from '@/workspace/server-info';
import { startSessionLifecycle } from '@/workspace/session-lifecycle';
import { startEndpointWatch } from '@/workspace/watch';

function reportTheme(): void {
    const { theme, resolved } = useTheme.getState();
    desktop()?.setTheme?.({
        resolved,
        followsSystem: theme === 'system',
        background: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()
    });
}

/* The background travels with the theme, so `styles.css` stays the only place the token is written down. */
function followThemeInShell(): void {
    reportTheme();

    useTheme.subscribe((state, previous) => {
        if (state.resolved !== previous.resolved || state.theme !== previous.theme) {
            reportTheme();
        }
    });

    // A palette that changes the ground changes it behind the page too, once it is picked: a preview stays in
    // this page, since the shell would give its ground to every window.
    usePalette.subscribe((state, previous) => {
        if (state.revision !== previous.revision && !state.previewing) {
            reportTheme();
        }
    });
}

/*
 * The recorder, the sources and the output of a window with a shell, decided once at boot since the shell
 * never changes under a window. A chunk of its own, so the start screen does not carry the encoder.
 */
function startCapture(): Promise<unknown> | null {
    if (IS_STATION || desktop() === null) {
        return null;
    }

    return import('@/capture/install')
        .then(({ installCaptureServices }) => installCaptureServices())
        .catch((error: unknown) => console.warn('[capture] the recorder did not load', error));
}

/* The desktop app carries its own chunks, so one failing there is no deploy, and a reload would only drop every page. */
function reloadOnStaleChunks(): void {
    if (desktop()) {
        return;
    }
    reloadOnStaleChunk({
        target: window,
        // Reached per call, since touching `sessionStorage` throws where a browser blocks storage.
        storage: { getItem: (key) => sessionStorage.getItem(key), setItem: (key, value) => sessionStorage.setItem(key, value) },
        reload: () => window.location.reload(),
        // The entry chunk's address carries the hash of the build.
        build: import.meta.url,
        prefetching: () => prefetcher.busy,
        // A lazy surface a person opened, or the action registry a command loads: both are theirs even beside a prefetch.
        failedOpen: (listener) => {
            const stops = [onLazyOpenError(listener), onClientActionLoadError(listener)];

            return () => {
                for (const stop of stops) {
                    stop();
                }
            };
        }
    });
}

/*
 * The order is the one the client needs, not alphabetical: a step whose place matters says why. The
 * hooks come first, so nothing below runs an action or opens a machine before they are installed.
 */
const STEPS: readonly (() => unknown)[] = [
    startTelemetry,
    // Before anything that writes a date or a number, so none of it is written in the default region first.
    connectFormat,
    // Before the first shortcut is written or matched, so none of them follows the page's guess instead of the shell.
    connectPlatform,
    connectWindowControls,
    reloadOnStaleChunks,
    // Before every other watcher, so a window that opens beside another follows what that one changes from the start.
    startSharedStorage,
    startSessionLifecycle,
    startSnoozeClock,
    startNodeActivityTouches,
    startWaitingSinceWatch,
    () => startAgentNotifications(),
    () => startBreakReminder(),
    startAttentionWatch,
    startServerInfo,
    startPing,
    startEndpointWatch,
    startStartupReport,
    watchDesktopUsage,
    startProcessWarnings,
    startTaskWatch,
    startRoutineWatch,
    startRemoteStatusWatch,
    startComputerWatch,
    startBrowserRunWatch,
    startSecretWatch,
    startProposalWatch,
    startTunnelProposalWatch,
    startMergeProposalWatch,
    startLaunchApprovalWatch,
    () => startConsentWatch(),
    startDeviceOperatedWatch,
    startPlanPanelWatch,
    startConnections,
    startProjectList,
    startWindowTabs,
    () => startWindowClosing(),
    // After the cached lists are in, so the switch screen can name the project it is opening.
    bootWindow,
    startShowViewWatch,
    startHandedView,
    startAgentProjectWatch,
    startPageHolds,
    startCapture,
    // With the window rather than its workspace: a recording of the window goes on when its project closes.
    startCaptureControls,
    () => syncAnimations(['status-pulse', 'design-shine']),
    () => startKeepAwakeMove(),
    // Before the account, since a `/link` address must leave the address bar and wait for whoever signs in.
    startLinkRequest,
    startPulsarAccount,
    startAutoRegistration,
    startRemovalWatch,
    startOnboarding,
    () => startAgentIntegrationsPrompt({ up: () => onboardingDialog.get() !== null, subscribe: (listener) => onboardingDialog.store.subscribe(listener) }),
    () => startWakeReconnect(pool, { networkChanged: forgetNetwork }),
    startProviderDetection,
    startLastSeen,
    () => refuseStrayDrops(document),
    followThemeInShell,
    () => (import.meta.env.DEV ? exposeTerminalTestHooks() : undefined)
];

/* The one place the client's boot order lives; `main.tsx` calls it and renders. */
export function wireClient(): void {
    installClientHooks();
    configureClient();

    for (const start of STEPS) {
        void start();
    }
}
