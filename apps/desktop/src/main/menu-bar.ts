import type { Windows } from '@adecore/shell';
import { splitAuxWindowKey } from '@ruimte/desktop-bridge';
import type { ActiveAgent, AppActivity } from '../agent-activity';
import { electron } from '../electron';
import { menuBarRows, type MenuBarRow } from '../menu-bar';
import type { DesktopIpc } from './ipc';

const { app, Menu, nativeImage, Tray } = electron;

interface MenuBarOptions {
    /* The mark as a template, so macOS colors it to the menu bar. */
    image: string;
    activity: () => AppActivity;
    language: () => string | undefined;
    windows: Pick<Windows, 'all' | 'focused' | 'holderOf' | 'keyOf' | 'restore'>;
}

interface MenuBar {
    /* Reads the agents and the language again. */
    refresh(): void;
}

function bringForward(window: Electron.BrowserWindow): void {
    if (window.isMinimized()) {
        window.restore();
    }

    window.show();
    // The click was on the menu bar, so another app is still the active one.
    app.focus({ steal: true });
    window.focus();
}

/* Ruimte in the menu bar of macOS. It only opens a window; it answers and approves nothing. */
export function installMenuBar(ipc: DesktopIpc, { image, activity, language, windows }: MenuBarOptions): MenuBar {
    let tray: Electron.Tray | null = null;
    let drawn = '';
    let open = false;

    const openApp = (): void => {
        const window = windows.focused();

        if (window === null) {
            windows.restore();
        } else {
            bringForward(window);
        }
    };

    const openAgent = ({ id, window: key, windowIds }: ActiveAgent): void => {
        const reporters = windows.all().filter((window) => windowIds.includes(window.id));
        const holder = key === null ? null : windows.holderOf(key);
        // An auxiliary window never leaves its project, so another one goes there, and brings it forward when it has the view.
        const main = reporters.filter((window) => splitAuxWindowKey(windows.keyOf(window) ?? '') === null);
        const front = windows.focused();
        const target = [holder, front].find((window) => window !== null && main.includes(window)) ?? main[0] ?? reporters[0];

        if (target === undefined) {
            openApp();

            return;
        }

        bringForward(target);
        target.webContents.send('menu-bar:open', id);
    };

    const itemOf = (row: MenuBarRow): Electron.MenuItemConstructorOptions => {
        switch (row.kind) {
            case 'separator':
                return { type: 'separator' };
            case 'header':
                return { type: 'header', label: row.label };
            case 'text':
                return { label: row.label, enabled: false };
            case 'open':
                return { label: row.label, click: openApp };
            case 'agent':
                return {
                    // Electron takes a single `&` for the mark of a shortcut and drops it.
                    label: row.label.replaceAll('&', '&&'),
                    ...(row.project === '' ? {} : { sublabel: row.project }),
                    click: () => openAgent(row.agent)
                };
        }
    };

    const refresh = (): void => {
        // A menu that is replaced while it is open loses the click it is about to get.
        if (tray === null || open) {
            return;
        }

        const { attention } = activity();
        const rows = menuBarRows(activity(), language(), app.name);
        const next = JSON.stringify([attention, rows]);

        if (next === drawn) {
            return;
        }

        drawn = next;

        const menu = Menu.buildFromTemplate(rows.map(itemOf));

        menu.on('menu-will-show', () => {
            open = true;
        });
        // The click comes after the close.
        menu.on('menu-will-close', () => {
            setTimeout(() => {
                open = false;
                refresh();
            }, 0);
        });

        tray.setContextMenu(menu);
        tray.setTitle(attention === 0 ? '' : String(attention), { fontType: 'monospacedDigit' });
    };

    ipc.on('menu-bar:show', (_event, shown: unknown) => {
        if (shown === true && tray === null) {
            const icon = nativeImage.createFromPath(image);
            icon.setTemplateImage(true);
            tray = new Tray(icon);
            tray.setToolTip(app.name);
            refresh();
        }

        if (shown === false && tray !== null) {
            tray.destroy();
            tray = null;
            drawn = '';
            open = false;
        }
    });

    return { refresh };
}
