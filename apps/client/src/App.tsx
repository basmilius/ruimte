import { ErrorBoundary, ShortcutHints, UIProvider, lazyNamed, prefetcher, LazyBoundary } from '@adecore/ui';
import i18next from 'i18next';
import { useEffect, type ReactNode } from 'react';
import { loadClientActionsWithWorkspace } from '@/action-port/client-action-loader';
import { startMachineUpdate } from '@/controllers/machine-update';
import { desktop, machineMode } from '@/desktop/bridge';
import '@/extensions/built-in';
import { startExtensions } from '@/extensions/watch';
import { useProjectSwitch } from '@/project/open';
import { DormantScreen, ProjectSwitchScreen } from '@/project/ProjectSwitchScreen';
import { windowDialogs } from '@/registry/dialogs';
import { allSettingsSections } from '@/settings/sections';
import { useAppShortcuts } from '@/shell/app-shortcuts';
import { useDockMenu } from '@/shell/dock-menu';
import { useNativeMenu } from '@/shell/menu/native-menu';
import { AppArrived } from '@/splash/AppArrived';
import { activeViewOf, useDocument } from '@/state/document';
import { useProject } from '@/state/project';
import { useSettings } from '@/state/settings';
import { useUi, type SettingsSectionId } from '@/state/ui';
import { startUpdates } from '@/state/updates';
import { auxWindowId } from '@/state/window-target';
import { FLOATING_FAILURE, failed } from '@/surface/surface-failure';
import { watchDrags } from '@/surface/view-drag';
import { fireAndForget } from '@/transport-api/transport';
import { ChatScopeProvider } from '@/workspace/ChatScopeProvider';
import { useWindow } from '@/workspace/window';

const WorkspaceShell = lazyNamed(async () => {
    const [{ installWorkspace }] = await Promise.all([import('@/wiring/workspace'), loadClientActionsWithWorkspace()]);
    installWorkspace();

    return import('@/shell/WorkspaceShell');
}, 'WorkspaceShell');
const HomeFrame = lazyNamed(() => import('@/shell/HomeFrame'), 'HomeFrame');
const FirstRunScreen = lazyNamed(() => import('@/onboarding/FirstRunScreen'), 'FirstRunScreen');
const BLANK = <div className="h-full w-full bg-bg" />;

/* Home, or the blank frame before it while a cold start is still trying the last project. */
function WindowContent() {
    const content = useWindow((s) => s.content);
    const booting = useWindow((s) => s.booting);
    const opening = useProjectSwitch((state) => state.kind === 'connecting' || state.kind === 'opening');
    const onStartScreen = content.kind !== 'workspace' && !booting && machineMode() !== 'ask';
    // A requested workspace loads beside its connection; an idle Home only prefetches it.
    useEffect(() => {
        if (opening) {
            void fireAndForget('WorkspaceShell.preload', WorkspaceShell.preload());
        } else if (onStartScreen) {
            void prefetcher.prefetch(WorkspaceShell.preload);
        }
    }, [onStartScreen, opening]);
    // A new install asks before anything runs, and only that install ever loads the screen.
    if (machineMode() === 'ask') {
        return (
            <ErrorBoundary label={failed('firstRun')}>
                <LazyBoundary fallback={BLANK}>
                    <FirstRunScreen />
                    <AppArrived />
                </LazyBoundary>
            </ErrorBoundary>
        );
    }
    if (content.kind === 'workspace') {
        return (
            <LazyBoundary fallback={BLANK}>
                <WorkspaceShell workspace={content.workspace} />
                <AppArrived />
            </LazyBoundary>
        );
    }
    return (
        <div className="relative h-full w-full bg-bg">
            {/* An auxiliary window never leaves its project, so it has no Home. */}
            {!booting && auxWindowId() === null && (
                <ErrorBoundary label={failed('home')}>
                    <LazyBoundary fallback={BLANK}>
                        <HomeFrame />
                        <AppArrived />
                    </LazyBoundary>
                </ErrorBoundary>
            )}
            <DormantScreen />
            <ProjectSwitchScreen />
        </div>
    );
}

/* A surface that floats over the window, so its failure is a card and the rest stays usable. */
function Floating({ surface, children }: { surface: string; children: ReactNode }) {
    return (
        <ErrorBoundary label={failed(surface)} compact className={FLOATING_FAILURE}>
            {children}
        </ErrorBoundary>
    );
}

export function App() {
    const name = useProject((s) => s.current?.name ?? null);
    useAppShortcuts();
    useNativeMenu();
    useDockMenu();
    const dialogs = windowDialogs.useAll();

    // The Electron window has no title of its own, so this names it as well.
    // Several auxiliary windows of one project differ only in what they show, so the title starts with the view in front.
    const view = useDocument((s) => (auxWindowId() === null ? null : (activeViewOf(s)?.name ?? null)));
    useEffect(() => {
        document.title = name ? `${view ? `${view} - ` : ''}${name} - Ruimte` : 'Ruimte';
    }, [name, view]);

    // Once, with the preference as it stands. The shell reads it again from About.
    useEffect(() => startUpdates(useSettings.getState().updatesAutoDownload, useSettings.getState().updatesTrack, startMachineUpdate) ?? undefined, []);

    // Every embedded page steps aside while a drag lasts, so it never swallows a drop meant for the cell under it.
    useEffect(() => watchDrags(), []);
    useEffect(() => startExtensions(), []);

    // The macOS application menu names a pane, and switches to it when the dialog is already open.
    useEffect(
        () =>
            desktop()?.onOpenSettings?.((section) => {
                const known = allSettingsSections().some((entry) => entry.id === section);
                useUi.getState().setSettings(known ? { open: true, section: section as SettingsSectionId } : { open: true });
            }),
        []
    );

    return (
        <UIProvider i18n={i18next}>
            <ChatScopeProvider>
                {/* The last resort, for a failure outside every view, node and panel. It unmounts the
                parked browser pages as well, which is why everything below carries a boundary of its own. */}
                <ErrorBoundary label={i18next.t('common:state.error')} className="fixed inset-0 bg-bg" reload>
                    <WindowContent />
                    {dialogs.map((dialog) =>
                        dialog.surface === null ? (
                            <dialog.component key={dialog.id} />
                        ) : (
                            <Floating key={dialog.id} surface={dialog.surface}>
                                <dialog.component />
                            </Floating>
                        )
                    )}
                    <Floating surface="shortcutHints">
                        <ShortcutHints />
                    </Floating>
                </ErrorBoundary>
            </ChatScopeProvider>
        </UIProvider>
    );
}
