import { Component, Suspense, useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { currentPrintJob, PRINT_ROOT_ID, RenderHoldsContext, subscribePrintJob } from '@/extensions/host/print-render';

/* Hands what failed inside a render to the render, which answers it as an error instead of printing a message. */
class PrintFailure extends Component<{ failed: (error: unknown) => void; children: ReactNode }, { failed: boolean }> {
    override state = { failed: false };

    static getDerivedStateFromError() {
        return { failed: true };
    }

    override componentDidCatch(error: unknown): void {
        this.props.failed(error);
    }

    override render() {
        return this.state.failed ? null : this.props.children;
    }
}

// Commits with the rest of its Suspense boundary, so its effect runs once every lazy part around it loaded.
function Settled({ settled }: { settled: () => void }) {
    useEffect(() => {
        settled();
    }, [settled]);

    return null;
}

/* Where a render draws, beside the rest of the window and outside its view until it prints. */
export function HostPrint() {
    const current = useSyncExternalStore(subscribePrintJob, currentPrintJob);

    if (current === null) {
        return null;
    }

    return createPortal(
        <div
            key={current.id}
            id={PRINT_ROOT_ID}
            data-theme={current.theme}
            className="bg-surface p-8 text-text"
            style={{ width: current.width }}
            ref={(element) => {
                if (element !== null) {
                    current.mounted(element);
                }
            }}
        >
            {current.css !== null && <style>{current.css}</style>}
            <PrintFailure failed={current.failed}>
                <RenderHoldsContext value={current.holds}>
                    <Suspense fallback={null}>
                        {current.node}
                        <Settled settled={current.settled} />
                    </Suspense>
                </RenderHoldsContext>
            </PrintFailure>
        </div>,
        document.body
    );
}
