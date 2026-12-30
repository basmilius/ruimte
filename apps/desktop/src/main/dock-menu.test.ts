import { describe, expect, test } from 'bun:test';
import { auxWindowKey } from '@ruimte/desktop-bridge';
import type { MenuItemConstructorOptions } from 'electron';
import { installDockMenu } from './dock-menu';
import type { DesktopIpc } from './ipc';

const MENU = { newWindow: 'New Window', projects: [{ key: 'local:p1', label: 'Atlas' }] };

function rig(keys: (string | null)[]) {
    const events: string[] = [];

    const pages = keys.map((key, id) => ({
        id,
        key,
        isMinimized: () => false,
        show: () => undefined,
        focus: () => void events.push(`focus ${id}`),
        webContents: { send: (channel: string, project: string) => void events.push(`${channel} ${id} ${project}`) }
    }));

    let template: MenuItemConstructorOptions[] = [];
    let report: (event: unknown, menu: unknown) => void = () => undefined;

    const ipc = {
        on: (_channel: string, listener: typeof report) => {
            report = listener;
        },
        senderWindow: (event: unknown) => event
    } as unknown as DesktopIpc;

    const dock = installDockMenu(ipc, {
        windows: {
            all: () => pages,
            focused: () => pages[0] ?? null,
            keyOf: (window: (typeof pages)[number]) => window.key,
            open: (key: string | null) => void events.push(`open ${key}`)
        } as never,
        raiseProject: (key) => pages.some((page) => page.key === key) && events.push(`raise ${key}`) > 0,
        setMenu: (next) => {
            template = next;
        },
        focusApp: () => void events.push('front')
    });

    return {
        dock,
        events,
        report: (id: number, menu: unknown = MENU) => report(pages[id], menu),
        labels: () => template.map((item) => item.label ?? item.type),
        pick: (label: string) => {
            const item = template.find((candidate) => candidate.label === label);
            (item?.click as (() => void) | undefined)?.();
        }
    };
}

describe('the Dock menu', () => {
    test('offers a new window before any page sent its projects', () => {
        const { pick, events, labels } = rig([]);

        expect(labels()).toEqual(['New Window']);
        pick('New Window');
        expect(events).toEqual(['open null', 'front']);
    });

    test('raises the window that has the project', () => {
        const { report, pick, events } = rig([null, 'local:p1']);

        report(0);
        pick('Atlas');
        expect(events).toEqual(['raise local:p1', 'front']);
    });

    test('hands another project to the window in front, passing over an auxiliary one', () => {
        const { report, pick, events } = rig([auxWindowKey('local:p2', 'a'), 'local:p2']);

        report(0);
        report(1);
        pick('Atlas');
        expect(events).toEqual(['focus 1', 'dock:open-project 1 local:p1', 'front']);
    });

    test('opens a window when no page listens, and keeps the last list', () => {
        const { dock, report, pick, events, labels } = rig([null]);

        report(0);
        report(0, { projects: 'nothing' });
        dock.forget(0);
        expect(labels()).toEqual(['Atlas', 'separator', 'New Window']);
        pick('Atlas');
        expect(events).toEqual(['open local:p1', 'front']);
    });
});
