import { clampColumnSize, IconButton, SlidingColumn } from '@adecore/ui';
import clsx from 'clsx';
import { createElement } from 'react';
import { useTranslation } from 'react-i18next';
import { HOME_PANELS } from '@/shell/home-panels';
import { PanelFrame } from '@/shell/PanelFrame';
import { DEFAULT_PANEL_WIDTH } from '@/shell/panels';
import { toggleHomePanel, useHomePanel } from '@/state/home-panel';

export function HomeOutputButton() {
    const { t } = useTranslation('shell');
    const open = useHomePanel((state) => state.open && state.kind === 'output');

    return (
        <IconButton icon={HOME_PANELS.output.icon} label={t('panel.names.output')} tooltipSide="left" active={open} onClick={() => toggleHomePanel('output')} />
    );
}

/* Output or Routines of every connected machine. `over` lays it on the page, where beside it the page would lose a column. */
export function HomePanel({ over, room }: { over: boolean; room: number }) {
    const { t } = useTranslation('shell');
    const open = useHomePanel((state) => state.open);
    const kind = useHomePanel((state) => state.kind);
    const stored = useHomePanel((state) => state.width);
    const { minWidth, component } = HOME_PANELS[kind];
    const bounds = { min: minWidth, max: () => Math.max(minWidth, room) };

    const column = (
        <SlidingColumn
            ref={(element) => element?.setAttribute('data-surface', 'panel')}
            open={open}
            edge={over}
            width={clampColumnSize(bounds, stored ?? DEFAULT_PANEL_WIDTH)}
            bounds={bounds}
            className={clsx(over && 'shadow-float')}
            onWidthChange={(width) => useHomePanel.setState({ width })}
        >
            <PanelFrame title={t(`panel.names.${kind}`)} resetKeys={[kind]}>
                {createElement(component)}
            </PanelFrame>
        </SlidingColumn>
    );

    return over ? <div className="absolute inset-y-0 right-0 z-20">{column}</div> : column;
}
