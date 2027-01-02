import { clampColumnSize, IconButton, SlidingColumn } from '@adecore/ui';
import clsx from 'clsx';
import { createElement, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { PANEL_COLUMN } from '@/home/own-host';
import { OwnPlace } from '@/home/OwnPlace';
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

interface HomePanelProps {
    host: HTMLElement;

    /* Lays it on the page, where beside it the page would lose a column. */
    over: boolean;
    room: number;

    /* Counts the places the host stands in: one while the panel is open or slides shut. */
    onPlaces(change: 1 | -1): void;
}

/* Where the panel of Home stands. What is in it comes from `HomePanelContents`. */
export function HomePanel({ host, over, room, onPlaces }: HomePanelProps) {
    const open = useHomePanel((state) => state.open);
    const kind = useHomePanel((state) => state.kind);
    const stored = useHomePanel((state) => state.width);
    const { minWidth } = HOME_PANELS[kind];
    const bounds = { min: minWidth, max: () => Math.max(minWidth, room) };

    const column = (
        <SlidingColumn
            open={open}
            edge={over}
            width={clampColumnSize(bounds, stored ?? DEFAULT_PANEL_WIDTH)}
            bounds={bounds}
            className={clsx(over && 'shadow-float')}
            onWidthChange={(width) => useHomePanel.setState({ width })}
        >
            <PanelPlace host={host} onPlaces={onPlaces} />
        </SlidingColumn>
    );

    return over ? <div className="absolute inset-y-0 right-0 z-20">{column}</div> : column;
}

function PanelPlace({ host, onPlaces }: Pick<HomePanelProps, 'host' | 'onPlaces'>) {
    useLayoutEffect(() => {
        onPlaces(1);

        return () => onPlaces(-1);
    }, [onPlaces]);

    return <OwnPlace host={host} className={PANEL_COLUMN} />;
}

/* Output or Routines of every connected machine, in the host and so in one place of the tree wherever that stands. */
export function HomePanelContents({ host }: { host: HTMLElement }) {
    const { t } = useTranslation('shell');
    const kind = useHomePanel((state) => state.kind);

    return createPortal(
        <PanelFrame title={t(`panel.names.${kind}`)} resetKeys={[kind]}>
            {createElement(HOME_PANELS[kind].component)}
        </PanelFrame>,
        host
    );
}
