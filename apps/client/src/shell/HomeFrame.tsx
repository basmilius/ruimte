import { UsageLimitsCard } from '@adecore/agents-react/usage';
import {
    ErrorBoundary,
    IconButton,
    Workspace,
    WorkspaceRail,
    WorkspaceRailSeparator,
    WorkspaceRailSpacer,
    WorkspaceTopRow,
    useWindowControlsInset
} from '@adecore/ui';
import { ChartNoAxesColumn, Search, Settings } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { hasLogoMenu } from '@/desktop/bridge';
import { HomeScreen } from '@/home/HomeScreen';
import { PagerBars } from '@/home/PagerBars';
import { ProjectMenu } from '@/project/ProjectMenu';
import { StationMenu } from '@/shell/menu/StationMenu';
import { useUsagePeekShown } from '@/shell/usage-peek';
import { useUi } from '@/state/ui';
import { IS_STATION } from '@/station';
import { useKeyOf } from '@/surface/shortcut-overrides';
import { failed } from '@/surface/surface-failure';
import { Brand } from '@/ui/Brand';
import { usageDialog } from '@/usage/dialog';
import { useConnectionDotShown } from '../machines/connection-dot';
import { ConnectionDot } from '../machines/ConnectionDot';
import { UpdateButtons } from './UpdateButtons';
import { useUpdatesShown } from './updates-shown';

const BRAND_PADDING_PX = 16;

function HomeTopRow() {
    const inset = useWindowControlsInset();

    return (
        <WorkspaceTopRow className="workspace-toolbar app-drag" style={{ paddingLeft: inset === undefined ? BRAND_PADDING_PX : inset + 8 }} slotless>
            {IS_STATION || hasLogoMenu() ? <StationMenu /> : <Brand className="pointer-events-none shrink-0" />}
            <div className="flex min-w-16 grow basis-0 items-center">
                <ProjectMenu />
            </div>
            <PagerBars className="shrink-0" />
            {/* As much room as before the bars, so they stand in the middle of what is left. */}
            <div className="grow basis-0" />
        </WorkspaceTopRow>
    );
}

function HomeRail() {
    const { t } = useTranslation('shell');
    const paletteOpen = useUi((state) => state.paletteOpen);
    const usagePeek = useUsagePeekShown((state) => state.shown);
    const paletteKey = useKeyOf('palette');
    const settingsKey = useKeyOf('settings');
    // These draw nothing while they have nothing to say, and their separator goes with them.
    const updates = useUpdatesShown();
    const connectionDot = useConnectionDotShown();

    return (
        <WorkspaceRail aria-label={t('rail.label')}>
            <IconButton
                icon={Search}
                label={t('toolbar.search')}
                kbd={paletteKey}
                tooltipSide="left"
                active={paletteOpen}
                onClick={() => useUi.getState().setPaletteOpen(true)}
            />
            <WorkspaceRailSpacer />
            <UpdateButtons />
            <ConnectionDot />
            {(updates || connectionDot) && <WorkspaceRailSeparator />}
            <UsageLimitsCard side="left" open={usagePeek}>
                <IconButton icon={ChartNoAxesColumn} label={t('sidebar.usage')} tooltip={false} onClick={() => usageDialog.set(true)} />
            </UsageLimitsCard>
            <IconButton
                icon={Settings}
                label={t('settingsDialog.title')}
                kbd={settingsKey}
                tooltipSide="left"
                onClick={() => useUi.getState().setSettings({ open: true })}
            />
        </WorkspaceRail>
    );
}

/* Home in the frame a project has, without the sheet: its first column stands on the window's own ground. */
export function HomeFrame() {
    return (
        <Workspace
            render={<main />}
            className="workspace [&>.ade-workspace-sheet]:bg-transparent! [&>.ade-workspace-sheet]:shadow-none! [&>.ade-workspace-sheet]:before:hidden!"
            rails={{
                top: (
                    <ErrorBoundary label={failed('toolbar')} compact className="shrink-0">
                        <HomeTopRow />
                    </ErrorBoundary>
                ),
                right: (
                    <ErrorBoundary label={failed('toolbar')} compact className="w-12 shrink-0">
                        <HomeRail />
                    </ErrorBoundary>
                )
            }}
        >
            <ErrorBoundary label={failed('home')}>
                <HomeScreen />
            </ErrorBoundary>
        </Workspace>
    );
}
