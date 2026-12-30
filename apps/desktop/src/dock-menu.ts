import { DOCK_PROJECT_LIMIT, splitAuxWindowKey, type DockMenu, type DockProject } from '@ruimte/desktop-bridge';
import type { MenuItemConstructorOptions } from 'electron';
import { isWindowKey } from './app-windows';

const LABEL_LIMIT = 120;

function labelOf(value: unknown): string | null {
    const label = typeof value === 'string' ? value.slice(0, LABEL_LIMIT).trim() : '';

    return label === '' ? null : label;
}

function projectOf(value: unknown): DockProject | null {
    if (typeof value !== 'object' || value === null) {
        return null;
    }

    const { key, label: name } = value as Record<string, unknown>;
    const label = labelOf(name);

    return isWindowKey(key) && splitAuxWindowKey(key) === null && label !== null ? { key, label } : null;
}

/* What a page sent for the Dock menu, or null when it is no menu. A row that names no project is left out. */
export function dockMenuOf(value: unknown): DockMenu | null {
    if (typeof value !== 'object' || value === null) {
        return null;
    }

    const { projects, newWindow: words } = value as Record<string, unknown>;
    const newWindow = labelOf(words);

    if (newWindow === null || !Array.isArray(projects)) {
        return null;
    }

    return {
        newWindow,
        projects: projects
            .slice(0, DOCK_PROJECT_LIMIT)
            .map(projectOf)
            .filter((project) => project !== null)
    };
}

export interface DockMenuClicks {
    openProject(key: string): void;
    openWindow(): void;
}

export function dockMenuTemplate(menu: DockMenu, clicks: DockMenuClicks): MenuItemConstructorOptions[] {
    const projects = menu.projects.map(({ key, label }): MenuItemConstructorOptions => ({
        // Electron takes a single ampersand for a mnemonic and drops it.
        label: label.replaceAll('&', '&&'),
        click: () => clicks.openProject(key)
    }));

    return [...projects, ...(projects.length > 0 ? [{ type: 'separator' } as const] : []), { label: menu.newWindow, click: () => clicks.openWindow() }];
}
