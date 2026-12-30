import { ErrorBoundary, LazyBoundary, PanelHeader } from '@adecore/ui';
import clsx from 'clsx';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { PanelHeaderProvider } from '@/surface/PanelHeaderSlot';

interface PanelFrameProps {
    title: string;
    headerClassName?: string;
    /* The panel's own controls, between its name and what its body puts in the header. */
    controls?: ReactNode;
    /* The end of the header, such as a close button. */
    end?: ReactNode;
    resetKeys?: readonly unknown[];
    children: ReactNode;
}

/* The header of a panel, which its body puts its own controls in, over that body. */
export function PanelFrame({ title, headerClassName, controls, end, resetKeys, children }: PanelFrameProps) {
    const { t } = useTranslation('shell');
    const [leading, setLeading] = useState<HTMLElement | null>(null);
    const [titleSignal, setTitleSignal] = useState<HTMLElement | null>(null);
    const [trailing, setTrailing] = useState<HTMLElement | null>(null);

    return (
        <>
            <PanelHeader variant="title-bar" className={clsx('app-drag', headerClassName)}>
                <div ref={setLeading} className="contents" />
                <div ref={setTitleSignal} className="panel-title-signal hidden" />
                <span className="panel-title shrink-0 text-xs font-medium text-text">{title}</span>
                {controls}
                <div ref={setTrailing} className="peer flex grow shrink-0 items-center gap-2" />
                {end}
            </PanelHeader>
            <PanelHeaderProvider hosts={{ leading, titleSignal, trailing }}>
                <ErrorBoundary label={t('panel.failed')} resetKeys={resetKeys} className="min-h-0 grow">
                    <LazyBoundary fallback={<div className="min-h-0 grow" />}>{children}</LazyBoundary>
                </ErrorBoundary>
            </PanelHeaderProvider>
        </>
    );
}
