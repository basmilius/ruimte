import { clampColumnSize } from '@adecore/ui';
import { SIDEBAR_BOUNDS, useSidebarWidth } from '@/sidebar/sidebar-width';
import { useWindowWidth } from '@/surface/useWindowWidth';

/* What the two columns of the agent and the rail keep beside the sidebar. */
const BESIDE_PX = 780;

function maxWidth(windowWidth: number): number {
    return Math.max(SIDEBAR_BOUNDS.min, Math.min(SIDEBAR_BOUNDS.max(), windowWidth - BESIDE_PX));
}

export const HOME_SIDEBAR_BOUNDS = { min: SIDEBAR_BOUNDS.min, max: () => maxWidth(window.innerWidth) };

/* The width a project's sidebar has too, so the edge stays in place between Home and a project. */
export function useHomeSidebarWidth(): number {
    const windowWidth = useWindowWidth();

    return clampColumnSize({ min: SIDEBAR_BOUNDS.min, max: () => maxWidth(windowWidth) }, useSidebarWidth());
}
