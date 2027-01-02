import { clampColumnSize, CloseButton, SlidingColumn, Separator } from '@adecore/ui';
import clsx from 'clsx';
import { createElement } from 'react';
import { useTranslation } from 'react-i18next';
import { SlotRow } from '@/extensions/SlotSurfaces';
import { PanelFrame } from '@/shell/PanelFrame';
import { closesFromRail, panelLabel, usePanelEntries } from '@/shell/panels';
import { useShownPanel, useUi } from '@/state/ui';
import { useKeyOf } from '@/surface/shortcut-overrides';
import { useInstantWidth } from '@/surface/useInstantWidth';
import { MIN_CANVAS_WIDTH, useWindowWidth } from '@/surface/useWindowWidth';

const DEFAULT_WIDTH = 540;

/* Keep the inner column at its stored width while the outer split animates, avoiding content reflow. */
export function Panel() {
    const { t } = useTranslation('shell');
    const panel = useShownPanel();
    const togglePanelKey = useKeyOf('panel-toggle');
    const open = panel.open;
    const stored = useUi((s) => s.panelWidth);
    const planOpen = useUi((s) => s.planOpen);
    const entry = usePanelEntries().find((candidate) => candidate.kind === panel.kind);
    const Body = entry?.component ?? null;
    const windowWidth = useWindowWidth();
    const bounds = { min: entry?.minWidth ?? 240, max: () => windowWidth - MIN_CANVAS_WIDTH };
    // The project may have been on a wider window than this one, so its width is clamped on the way in.
    const width = entry?.width ?? clampColumnSize(bounds, stored ?? DEFAULT_WIDTH);

    const instant = useInstantWidth();

    const label = entry === undefined ? t('panel.fallback') : panelLabel(entry);

    return (
        <SlidingColumn
            // SlidingColumn draws the element, so a theme's hook is set on it from here.
            ref={(element) => element?.setAttribute('data-surface', 'panel')}
            open={open}
            // Beside the sheet its edge is the sheet's; beside an open plan it draws its own line.
            edge={planOpen}
            width={width}
            bounds={bounds}
            instant={instant}
            onWidthChange={entry?.width === undefined ? (next) => useUi.getState().setPanelWidth(next) : undefined}
        >
            <PanelFrame
                title={label}
                // The column's own line stands there already beside an open plan.
                headerClassName={clsx(planOpen && 'after:hidden')}
                controls={<SlotRow place="panelHeader" context={{ panel: panel.kind }} />}
                end={
                    // A panel with a toggle in the rail closes there; one without keeps a close button of its own.
                    entry !== undefined &&
                    !closesFromRail(entry.kind) && (
                        <>
                            <Separator className="peer-empty:hidden" />
                            <CloseButton
                                label={t('panel.close', { name: label })}
                                kbd={togglePanelKey}
                                onClick={() => useUi.getState().setPanel({ open: false })}
                            />
                        </>
                    )
                }
                resetKeys={[panel.kind]}
            >
                {Body !== null && createElement(Body)}
            </PanelFrame>
        </SlidingColumn>
    );
}
