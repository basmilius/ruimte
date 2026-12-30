import { appActivity, windowActivityOf, type AppActivity, type WindowActivity } from '../agent-activity';
import { electron } from '../electron';
import type { DesktopIpc } from './ipc';

const { app } = electron;

interface AgentActivities {
    /* What every window reports together, which the quit question and the menu bar name. */
    total(): AppActivity;
    /* Lets the report of a window go, as one that closes or reloads does. */
    drop(windowId: number): void;
}

export function installAgentActivity(ipc: DesktopIpc, changed: () => void): AgentActivities {
    // By window id. The shell counts nothing itself, so the badge, the menu bar and the quit dialog agree with the toolbar.
    const activities = new Map<number, WindowActivity>();
    let total: AppActivity = appActivity([]);

    const set = (windowId: number, activity: WindowActivity | null): void => {
        if (activity === null) {
            activities.delete(windowId);
        } else {
            activities.set(windowId, activity);
        }

        total = appActivity(activities);

        // A dock badge is macOS and Linux; Windows has none and Electron's call does nothing there.
        if (process.platform !== 'win32') {
            app.setBadgeCount(total.attention);
        }

        changed();
    };

    ipc.on('agents:activity', (event, activity: unknown) => {
        const window = ipc.senderWindow(event);

        if (window) {
            set(window.id, windowActivityOf(activity));
        }
    });

    return {
        total: () => total,
        drop: (windowId) => set(windowId, null)
    };
}
