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
    /* Whether a window that the restart asked closes now without being asked again. */
    closesUnasked(): boolean;
}

function rig(mode: MachineMode, options: { writeFails?: boolean; removeFails?: boolean; staysOpen?: boolean } = {}): Rig {
    const events: string[] = [];
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
    const later: Array<() => void> = [];
    const ipc = { handle: (channel: string, handler: unknown) => void handlers.set(channel, handler as never), on: () => undefined } as unknown as DesktopIpc;
    const closing = new WindowClosing({ tell: () => undefined, show: () => undefined, later: () => () => undefined });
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
        settleWindows: async () => {
            closing.take(1, 'ready');
            const settled = closing.settle([1]);
            closing.take(1, options.staysOpen ? 'stay' : 'close');

            return settled;
        },
        calledOff: () => closing.calledOff(),
        relaunch: () => void events.push('relaunch'),
        later: (run) => void later.push(run)
    });
    return {
        events,
        settleWindows: () => handlers.get('machine:settle-windows')!({}) as Promise<unknown>,
        choose: (next) => handlers.get('machine:choose')!({}, next) as Promise<unknown>,
        runLater: () => later.splice(0).forEach((run) => run()),
        closesUnasked: () => closing.mayClose(1, () => undefined)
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
