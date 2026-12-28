import { ErrorBoundary, lazyNamed, LazyBoundary, Separator, WorkspaceTopRow, useWindowControlsInset } from '@adecore/ui';
import { useTranslation } from 'react-i18next';
import { BrowserControlOverviewItem } from '@/browser/BrowserControlItems';
import { hasLogoMenu } from '@/desktop/bridge';
import { ProjectMenu } from '@/project/ProjectMenu';
import { StationMenu } from '@/shell/menu/StationMenu';
import { useSidebarWidth } from '@/sidebar/sidebar-width';
import { SidebarToggle } from '@/sidebar/SidebarToggle';
import { useDiagram } from '@/state/diagram';
import { useDrawing } from '@/state/drawing';
import { useProject } from '@/state/project';
import { useSettings } from '@/state/settings';
import { useUi } from '@/state/ui';
import { IS_STATION } from '@/station';
import { Brand } from '@/ui/Brand';

const ProjectTabs = lazyNamed(() => import('@/shell/ProjectTabs'), 'ProjectTabs');

/* Without traffic lights the wordmark starts where the icons of the views below it do. */
const BRAND_PADDING_PX = 16;

/*
 * The title bar over the whole window: Ruimte, the project, and beside them the bar of a lone cell, which
 * the cell draws in the row's slot.
 */
export function TopRow() {
    const { t } = useTranslation('shell');
    const projectDirty = useProject((s) => s.dirty);
    const drawingDirty = useDrawing((s) => s.dirty);
    const diagramDirty = useDiagram((s) => s.dirty);
    const dirty = projectDirty || drawingDirty || diagramDirty;
    const switching = useProject((s) => s.switching);
    const tabs = useSettings((s) => s.projectNavigation === 'tabs');
    const inset = useWindowControlsInset();
    const paddingLeft = inset === undefined ? BRAND_PADDING_PX : inset + 8;
    const sidebarOpen = useUi((s) => s.sidebarOpen);
    const sidebarWidth = useSidebarWidth();
    const brand = IS_STATION || hasLogoMenu() ? <StationMenu /> : <Brand className="pointer-events-none shrink-0" />;

    // As wide as the sidebar under it, room for the window's controls included, so the separator stands in line with the edge of the work.
    const lead = (
        <div className="title-bar-lead flex shrink-0 items-center gap-1.5" style={{ paddingLeft, minWidth: sidebarOpen ? sidebarWidth : 0 }}>
            {brand}
            <SidebarToggle />
            {/* What the sidebar is wider than the two before it. Too little of it leaves no room for a separator. */}
            <div className="@container -ml-1.5 flex grow justify-end">
                <Separator orientation="vertical" className="hidden @min-[8px]:block" />
            </div>
        </div>
    );

    return (
        <WorkspaceTopRow
            // `app-drag` for the client's own rules about what in a drag region still answers the pointer.
            className="workspace-toolbar app-drag"
            style={{ paddingLeft: 0 }}
            // Project tabs take the row, and the view keeps a bar of its own under it.
            slotless={tabs}
        >
            {tabs ? (
                <>
                    {lead}
                    <ErrorBoundary label={t('projectTabs.failed')} className="flex min-w-0 grow">
                        <LazyBoundary fallback={<div className="grow" />}>
                            <ProjectTabs dirty={dirty} />
                        </LazyBoundary>
                    </ErrorBoundary>
                </>
            ) : (
                <>
                    {lead}
                    <div className="flex min-w-16 shrink-8 items-center gap-1.5">
                        <ProjectMenu extraItems={<BrowserControlOverviewItem />} />
                        {dirty && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-text-faint" />}
                    </div>
                </>
            )}
            {/* With tabs the dot sits on the tab in front. */}
            <span role="status" aria-live="polite" className="sr-only">
                {dirty ? t('toolbar.unsaved') : t('toolbar.saved')}
            </span>
            {switching && <div className="progress-line absolute inset-x-0 bottom-0" role="progressbar" aria-label={t('toolbar.opening')} />}
        </WorkspaceTopRow>
    );
}
