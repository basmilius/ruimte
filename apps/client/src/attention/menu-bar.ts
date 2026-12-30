import { desktop } from '@/desktop/bridge';
import { useSettings } from '@/state/settings';
import { announcedNodes } from './announced-nodes';
import { openerOf } from './open-node';

function openAgent(key: string): void {
    // It may have left its project while the menu was open.
    const node = announcedNodes().find((entry) => entry.key === key);

    if (node !== undefined) {
        openerOf(node)();
    }
}

/* The item in the menu bar of macOS: whether it is there, and going to the agent a person picked in its menu. */
export function startMenuBar(): (() => void) | undefined {
    const menuBar = desktop()?.menuBar;

    if (menuBar === undefined) {
        return;
    }

    menuBar.show(useSettings.getState().menuBarItem);

    const offSettings = useSettings.subscribe((state, previous) => {
        if (state.menuBarItem !== previous.menuBarItem) {
            menuBar.show(state.menuBarItem);
        }
    });
    const offOpen = menuBar.onOpen(openAgent);

    return () => {
        offSettings();
        offOpen();
    };
}
