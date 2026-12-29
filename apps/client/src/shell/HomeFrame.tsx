import { UsageLimitsCard } from '@adecore/agents-react/usage';
import {
    ErrorBoundary,
    IconButton,
    ScrollArea,
    SlidingColumn,
    Workspace,
    WorkspaceRail,
    WorkspaceRailSeparator,
    WorkspaceRailSpacer,
    WorkspaceTopRow,
    useMeasuredWidth,
    useWindowControlsInset
} from '@adecore/ui';
import { ChartNoAxesColumn, Search, Settings } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { hasLogoMenu } from '@/desktop/bridge';
import { columnsFor, HOME_COLUMNS } from '@/home/columns';
import { HOME_SIDEBAR_BOUNDS, useHomeSidebarWidth } from '@/home/home-sidebar-width';
import { HomeScreen } from '@/home/HomeScreen';
import { createOwnHost } from '@/home/own-host';
import { OwnPlace } from '@/home/OwnPlace';
import { usePager } from '@/home/pager-state';
import { PagerBars } from '@/home/PagerBars';
import { ProjectMenu } from '@/project/ProjectMenu';
import { StationMenu } from '@/shell/menu/StationMenu';
import { TitleBarLead } from '@/shell/TitleBarLead';
import { useUsagePeekShown } from '@/shell/usage-peek';
import { useSettings } from '@/state/settings';
import { useUi } from '@/state/ui';
import { IS_STATION } from '@/station';
import { useKeyOf } from '@/surface/shortcut-overrides';
import { failed } from '@/surface/surface-failure';
import { useInstantWidth } from '@/surface/useInstantWidth';
import { Brand } from '@/ui/Brand';
import { usageDialog } from '@/usage/dialog';
import { useConnectionDotShown } from '../machines/connection-dot';
import { ConnectionDot } from '../machines/ConnectionDot';
import { UpdateButtons } from './UpdateButtons';
import { useUpdatesShown } from './updates-shown';

const BRAND_PADDING_PX = 16;
const RAIL_PX = 48;

function HomeTopRow({ sidebarWidth }: { sidebarWidth: number }) {
    const inset = useWindowControlsInset();

    return (
        <WorkspaceTopRow className="workspace-toolbar app-drag" style={{ paddingLeft: 0 }} slotless>
            <TitleBarLead paddingLeft={inset === undefined ? BRAND_PADDING_PX : inset + 8} sidebarWidth={sidebarWidth}>
                {IS_STATION || hasLogoMenu() ? <StationMenu /> : <Brand className="pointer-events-none shrink-0" />}
            </TitleBarLead>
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

/*
 * Home in the frame a project has: its own column is the sidebar and the page of the agent the sheet. Where the
 * three columns do not fit there is no sidebar, and all of them are pages on the sheet.
 */
export function HomeFrame() {
    const [measure, width] = useMeasuredWidth();
    const before = usePager((state) => state.count);
    const count = width === 0 ? before : columnsFor(width - RAIL_PX);
    const beside = count === HOME_COLUMNS;
    const [ownHost] = useState(createOwnHost);
    const layout = useSettings((state) => state.panelLayout);
    const sidebarWidth = useHomeSidebarWidth();
    const instant = useInstantWidth();

    return (
        <Workspace
            ref={measure}
            render={<main />}
            className="workspace"
            layout={layout}
            sidebarWidth="auto"
            sidebarPlacement="outside"
            sidebar={
                beside && (
                    <SlidingColumn
                        side="left"
                        open
                        // The line beside it is the edge of the sheet.
                        edge={false}
                        width={sidebarWidth}
                        bounds={HOME_SIDEBAR_BOUNDS}
                        instant={instant}
                        onWidthChange={(next) => useUi.getState().setSidebarWidth(next)}
                    >
                        <ScrollArea className="h-full" viewportClassName="px-2 pt-2 pb-6">
                            <OwnPlace host={ownHost} />
                        </ScrollArea>
                    </SlidingColumn>
                )
            }
            rails={{
                top: (
                    <ErrorBoundary label={failed('toolbar')} compact className="shrink-0">
                        <HomeTopRow sidebarWidth={beside ? sidebarWidth : 0} />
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
                <HomeScreen count={count} ownHost={ownHost} />
            </ErrorBoundary>
        </Workspace>
    );
}
