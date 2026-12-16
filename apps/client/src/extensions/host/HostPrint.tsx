import { Suspense, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { currentPrintJob, PRINT_ROOT_ID, subscribePrintJob } from '@/extensions/host/print-render';

/* Where a render draws, beside the rest of the window and outside its view until it prints. */
export function HostPrint() {
    const current = useSyncExternalStore(subscribePrintJob, currentPrintJob);

    if (current === null) {
        return null;
    }

    return createPortal(
        <div
            id={PRINT_ROOT_ID}
            data-theme={current.theme}
            className="bg-surface p-8 text-text"
            ref={(element) => {
                if (element !== null) {
                    current.mounted(element);
                }
            }}
        >
            {current.css !== undefined && <style>{current.css}</style>}
            <Suspense fallback={null}>{current.node}</Suspense>
        </div>,
        document.body
    );
}
