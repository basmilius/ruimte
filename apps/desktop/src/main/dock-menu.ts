import type { Windows } from '@adecore/shell';
import { splitAuxWindowKey, type DockMenu } from '@ruimte/desktop-bridge';
import { dockMenuOf, dockMenuTemplate } from '../dock-menu';
import type { DesktopIpc } from './ipc';

interface DockMenuOptions {
    windows: Pick<Windows, 'all' | 'focused' | 'keyOf' | 'open'>;
    /* Brings the window that has a project to the front; false when no window has it. */
    raiseProject(key: string): boolean;
    setMenu(template: Electron.MenuItemConstructorOptions[]): void;
    focusApp(): void;
}

interface DockMenus {
    /* The page of a window went or reloads, so it hears nothing until it sends its menu again. */
    forget(windowId: number): void;
}

/*
 * The menu of the Dock icon on macOS. The shell knows no recent projects, so it draws what a page last
 * sent and keeps that after the last window closed.
 */
export function installDockMenu(ipc: DesktopIpc, { windows, raiseProject, setMenu, focusApp }: DockMenuOptions): DockMenus {
    // A page listens from its first menu on.
    const listening = new Set<number>();

    /* The window in front that can show another project, which an auxiliary window never does. */
    const frontWindow = (): Electron.BrowserWindow | null =>
        [windows.focused(), ...windows.all()].find((window) => {
            if (window === null || !listening.has(window.id)) {
                return false;
            }

            const key = windows.keyOf(window);

            return key === null || splitAuxWindowKey(key) === null;
        }) ?? null;

    const openProject = (key: string): void => {
        if (raiseProject(key)) {
            return;
        }

        const window = frontWindow();

        if (window === null) {
            windows.open(key);

            return;
        }

        if (window.isMinimized()) {
            window.restore();
        }

        window.show();
        window.focus();
        window.webContents.send('dock:open-project', key);
    };

    /* Picking an item of a Dock menu does not bring its app to the front. */
    const inFront = (run: () => void): void => {
        run();
        focusApp();
    };

    const draw = (menu: DockMenu): void => {
        setMenu(
            dockMenuTemplate(menu, {
                openProject: (key) => inFront(() => openProject(key)),
                openWindow: () => inFront(() => windows.open(null))
            })
        );
    };

    ipc.on('dock:menu', (event, value: unknown) => {
        const window = ipc.senderWindow(event);
        const menu = dockMenuOf(value);

        if (window === null || menu === null) {
            return;
        }

        listening.add(window.id);
        draw(menu);
    });

    draw({ projects: [], newWindow: 'New Window' });

    return {
        forget: (windowId) => void listening.delete(windowId)
    };
}
