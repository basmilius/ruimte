import { EmptyState, Icon } from '@adecore/ui';
import { Camera, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useFileToolbarSlot } from '@/surface/panels/file-toolbar-slot';

/* What a node shows in place of its body: one line, or a title over a line of detail. */
export function NodePlate({ icon, busy, children }: { icon?: LucideIcon; busy?: boolean; children: ReactNode }) {
    return (
        <div className="grid h-full w-full place-items-center px-4">
            <EmptyState icon={icon} busy={busy}>
                <span className="flex flex-col gap-1">{children}</span>
            </EmptyState>
        </div>
    );
}

/* The last picture of a page or file kept past the render distance, with a camera in its corner to say it is a picture. */
export function NodePicture({ imageUrl, label }: { imageUrl: string; label: string }) {
    return (
        <div className="relative h-full w-full overflow-hidden bg-surface-sunken" role="img" aria-label={label}>
            <img src={imageUrl} alt="" className="h-full w-full object-cover object-top" draggable={false} />
            <div className="absolute right-3 bottom-3 flex items-center justify-center rounded-full border border-border bg-surface-raised p-2 text-text-muted">
                <Icon icon={Camera} size={24} />
            </div>
        </div>
    );
}

export function NodeHeaderControls({ children }: { children: ReactNode }) {
    const { host } = useFileToolbarSlot();
    return host === null ? null : createPortal(children, host);
}
