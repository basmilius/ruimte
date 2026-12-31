import { clampColumnSize, IconButton, SlidingColumn } from '@adecore/ui';
import clsx from 'clsx';
import { createElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useHomeMachine } from '@/home/home-machine';
import { HomeMachineScope } from '@/home/HomeMachineScope';
import { toggleHomeOutput, useHomeOutput } from '@/home/output-panel';
import { OUTPUT_PANEL } from '@/output/panel';
import { PanelFrame } from '@/shell/PanelFrame';
import { useMachineAnswers } from '@/transport/features';

/* Stays while Output is open, also on a machine that has none to show or is away, since nothing else closes it. */
export function HomeOutputButton() {
    const { t } = useTranslation('shell');
    const open = useHomeOutput((state) => state.open);
    const { machine } = useHomeMachine();
    const answers = useMachineAnswers(machine?.id ?? '', 'artifact.list');

    return (
        (answers || open) && <IconButton icon={OUTPUT_PANEL.icon} label={t('panel.names.output')} tooltipSide="left" active={open} onClick={toggleHomeOutput} />
    );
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
