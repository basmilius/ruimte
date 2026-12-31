import { describe, expect, test } from 'bun:test';
import type { MachineMode } from '@ruimte/desktop-bridge';
import type { MachineModeFile } from '../machine-mode';
import { WindowClosing } from '../window-closing';
import type { DesktopIpc } from './ipc';
import { installMachineMode } from './machine-mode';

interface Rig {
    events: string[];
    choose(next: unknown): Promise<unknown>;
    settleWindows(): Promise<unknown>;
    runLater(): void;
    /* The window of the page that asks, 1, closes. */
    closeAsking(): void;
    /* That page says it does not go on. */
    giveUp(): void;
    quit(): Promise<boolean>;
    /* Whether the other window that the restart asked, 2, closes now without being asked again. */
    closesUnasked(): boolean;
}

function rig(mode: MachineMode, options: { writeFails?: boolean; removeFails?: boolean; staysOpen?: boolean } = {}): Rig {
    const events: string[] = [];
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
    const later: Array<() => void> = [];
    const ipc = {
        handle: (channel: string, handler: unknown) => void handlers.set(channel, handler as never),
        on: (channel: string, handler: unknown) => void handlers.set(channel, handler as never),
        senderWindow: () => ({ id: 1 })
    } as unknown as DesktopIpc;
    const closing: WindowClosing = new WindowClosing({
        tell: (windowId) => queueMicrotask(() => closing.take(windowId, options.staysOpen ? 'stay' : 'close')),
        show: () => undefined,
        stays: () => undefined,
        later: () => () => undefined
    });
    closing.take(1, 'ready');
    closing.take(2, 'ready');
    const store: MachineModeFile = {
        read: () => null,
        write(next) {
            events.push(`write ${next}`);
            if (options.writeFails && next !== mode) {
                throw new Error('disk full');
            }
        }
    };
    installMachineMode(ipc, {
        mode,
        store,
        machine: {
            stopPreview: async () => ({ work: null, home: '~/.ruimte', commandLine: false }),
            stopOnQuit: (stop) => void events.push(`stopOnQuit ${stop}`),
            removeOwnService() {
                events.push('removeOwnService');
                if (options.removeFails) {
                    throw new Error('launchctl failed');
                }
            }
        },
        settleWindows: (asker) => closing.settle(() => [1, 2], asker),
        calledOff: (asker) => (asker === undefined ? closing.calledOff() : closing.gaveUp(asker)),
        relaunch: () => void events.push('relaunch'),
        later: (run) => void later.push(run)
    });
    return {
        events,
        settleWindows: () => handlers.get('machine:settle-windows')!({}) as Promise<unknown>,
        choose: (next) => handlers.get('machine:choose')!({}, next) as Promise<unknown>,
        runLater: () => later.splice(0).forEach((run) => run()),
        closeAsking: () => closing.drop(1),
        giveUp: () => void handlers.get('machine:called-off')!({}),
        quit: () => closing.settle(() => [1, 2]),
        closesUnasked: () => closing.mayClose(2, () => undefined)
    };
}

describe('machine:choose', () => {
    test('refuses a mode it does not know and touches nothing', async () => {
        const shell = rig('local');
        for (const next of ['ask', 'remote', null]) {
            await expect(shell.choose(next)).rejects.toThrow('Unknown machine mode');
        }
        expect(shell.events).toEqual([]);
    });

    test('writes the choice before anything stops, and relaunches only after the reply', async () => {
        const shell = rig('local');
        await shell.choose('none');
        expect(shell.events).toEqual(['write none', 'removeOwnService', 'stopOnQuit true']);
        shell.runLater();
        expect(shell.events.at(-1)).toBe('relaunch');
    });

    test('choosing without stopping a machine still writes the choice and defers relaunch', async () => {
        const choices: Array<[MachineMode, 'local' | 'none']> = [
            ['ask', 'none'],
            ['none', 'local'],
            ['local', 'local']
        ];
        for (const [current, next] of choices) {
            const shell = rig(current);
            await shell.choose(next);
            expect(shell.events).toEqual([`write ${next}`, 'stopOnQuit false']);
            shell.runLater();
            expect(shell.events).toEqual([`write ${next}`, 'stopOnQuit false', 'relaunch']);
        }
    });

    test('a write that fails rejects before anything stopped, and the choice can be made again', async () => {
        const shell = rig('local', { writeFails: true });
        await expect(shell.choose('none')).rejects.toThrow('disk full');
        expect(shell.events).toEqual(['write none']);
        shell.runLater();
        expect(shell.events).toEqual(['write none']);
        await expect(shell.choose('none')).rejects.toThrow('disk full');
    });

    test('a definition that cannot be removed puts the old mode back and rejects', async () => {
        const shell = rig('local', { removeFails: true });
        await expect(shell.choose('none')).rejects.toThrow('launchctl failed');
        expect(shell.events).toEqual(['write none', 'removeOwnService', 'write local']);
    });

    test('the page hears that a person stays for unsaved work before it changes anything', async () => {
        const shell = rig('local', { staysOpen: true });

        expect(await shell.settleWindows()).toBe(false);
        expect(shell.events).toEqual([]);
    });

    test('the other window asks again when the page that asked for the restart goes before it chose', async () => {
        const shell = rig('local');

        expect(await shell.settleWindows()).toBe(true);
        shell.closeAsking();

        expect(shell.closesUnasked()).toBe(false);
    });

    test('a page that does not go on after all leaves a quit that started meanwhile alone', async () => {
        const shell = rig('local');
        await shell.settleWindows();
        await shell.quit();

        shell.giveUp();

        expect(shell.closesUnasked()).toBe(true);
    });

    test('a choice that was made holds for the other window while the page that made it goes', async () => {
        const shell = rig('local');
        await shell.settleWindows();
        await shell.choose('none');
        shell.closeAsking();

        expect(shell.closesUnasked()).toBe(true);
    });

    test.each([
        ['the choice cannot be written', { writeFails: true }],
        ['the service cannot be removed', { removeFails: true }]
    ])('a window asks again at its next close when %s', async (_why, fails) => {
        const shell = rig('local', fails);

        await expect(shell.choose('none')).rejects.toThrow();
        expect(shell.closesUnasked()).toBe(false);
    });

    test('a recording the person keeps leaves the mode and the service as they were, and the choice open', async () => {
        const shell = rig('local', { staysOpen: true });

        await expect(shell.choose('none')).rejects.toThrow('A window keeps the app open');
        await expect(shell.choose('none')).rejects.toThrow('A window keeps the app open');
        shell.runLater();
        expect(shell.events).toEqual([]);
    });

    test('once a choice is on its way every later one is refused', async () => {
        const shell = rig('local');
        const first = shell.choose('none');
        await expect(shell.choose('local')).rejects.toThrow('already switching');
        await first;
        await expect(shell.choose('none')).rejects.toThrow('already switching');
        shell.runLater();
        expect(shell.events.filter((event) => event.startsWith('write'))).toEqual(['write none']);
        expect(shell.events.filter((event) => event === 'relaunch')).toHaveLength(1);
    });
});
