import { clampColumnSize, IconButton, SlidingColumn } from '@adecore/ui';
import clsx from 'clsx';
import { createElement } from 'react';
import { useTranslation } from 'react-i18next';
import { HomeMachineScope } from '@/home/HomeMachineScope';
import { toggleHomeOutput, useHomeOutput } from '@/home/output-panel';
import { OUTPUT_PANEL } from '@/output/panel';
import { PanelFrame } from '@/shell/PanelFrame';
import { useEndpointId } from '@/state/current-endpoint';
import { useMachineAnswers } from '@/transport/features';

export function HomeOutputButton() {
    const { t } = useTranslation('shell');
    const open = useHomeOutput((state) => state.open);
    const answers = useMachineAnswers(useEndpointId(), 'artifact.list');

    return answers && <IconButton icon={OUTPUT_PANEL.icon} label={t('panel.names.output')} tooltipSide="left" active={open} onClick={toggleHomeOutput} />;
}

/* Output of the machine that keeps Home. `over` lays it on the page, where beside it the page would lose a column. */
export function HomeOutput({ over, room }: { over: boolean; room: number }) {
    const { t } = useTranslation('shell');
    const open = useHomeOutput((state) => state.open);
    const stored = useHomeOutput((state) => state.width);
    const bounds = { min: OUTPUT_PANEL.minWidth, max: () => Math.max(OUTPUT_PANEL.minWidth, room) };

    const column = (
        <SlidingColumn
            ref={(element) => element?.setAttribute('data-surface', 'panel')}
            open={open}
            edge={over}
            width={clampColumnSize(bounds, stored)}
            bounds={bounds}
            className={clsx(over && 'shadow-float')}
            onWidthChange={(width) => useHomeOutput.setState({ width })}
        >
            <PanelFrame title={t('panel.names.output')}>
                <HomeMachineScope>{createElement(OUTPUT_PANEL.component)}</HomeMachineScope>
            </PanelFrame>
        </SlidingColumn>
    );

    return over ? <div className="absolute inset-y-0 right-0 z-20">{column}</div> : column;
}
