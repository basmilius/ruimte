import { Separator } from '@adecore/ui';
import type { ReactNode } from 'react';

interface TitleBarLeadProps {
    paddingLeft: number;
    /* How wide the sidebar under it stands, 0 without one. */
    sidebarWidth: number;
    children: ReactNode;
}

/* The start of the title bar, as wide as the sidebar under it, room for the window's controls included, so the separator stands in line with the edge of the work. */
export function TitleBarLead({ paddingLeft, sidebarWidth, children }: TitleBarLeadProps) {
    return (
        <div className="title-bar-lead flex shrink-0 items-center gap-1.5" style={{ paddingLeft, minWidth: sidebarWidth }}>
            {children}
            {/* What the sidebar is wider than what stands before it. Too little of it leaves no room for a separator. */}
            <div className="@container -ml-1.5 flex grow justify-end">
                <Separator orientation="vertical" className="hidden @min-[8px]:block" />
            </div>
        </div>
    );
}
