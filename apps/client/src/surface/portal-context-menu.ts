import { cameThroughPortal } from '@adecore/ui';

type ContextMenuPress = Parameters<typeof cameThroughPortal>[0] & { preventBaseUIHandler: () => void };

/* For a `ContextMenu.Trigger` with a menu among its children: a right-click in that menu is not one on what is around it. */
export function ignorePortalContextMenu(event: ContextMenuPress): void {
    if (cameThroughPortal(event)) {
        event.preventBaseUIHandler();
    }
}
