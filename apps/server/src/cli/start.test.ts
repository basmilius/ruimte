import { describe, expect, test } from 'bun:test';
import type { HomeHolder } from '@ruimte/service/home';
import type { RunningMachine } from './fatal.ts';
import { startMachine, type StartDeps } from './start.ts';

const address = { host: '127.0.0.1', port: 4210, home: '/home/bas/.ruimte' };

/* `holders` is what each try for the home answers in turn; after the last one the home is free. */
function fakes(options: { taken?: boolean; holders?: HomeHolder[]; running?: RunningMachine | null; start?: () => Promise<void> }) {
    const calls: string[] = [];
    const lines: string[] = [];
    const holders = [...(options.holders ?? [])];
    const deps: StartDeps = {
        portTaken: async () => {
            calls.push('portTaken');
            return options.taken ?? false;
        },
        askRunningMachine: async () => {
            calls.push('askRunningMachine');
            return options.running ?? null;
        },
        holdHome: () => {
            calls.push('holdHome');
            return holders.shift() ?? null;
        },
        wait: async () => {
            calls.push('wait');
        },
        start: async () => {
            calls.push('start');
            await options.start?.();
        },
        err: (line) => lines.push(line)
    };
    return { deps, calls, lines };
}

describe('startMachine', () => {
    test('a free port starts the machine without asking anyone on it', async () => {
        const { deps, calls, lines } = fakes({});
        expect(await startMachine(address, deps)).toBeNull();
        expect(calls).toEqual(['portTaken', 'holdHome', 'start']);
        expect(lines).toEqual([]);
    });

    test('a taken port refuses before anything starts', async () => {
        const { deps, calls, lines } = fakes({ taken: true, running: { version: '0.4.0', service: true } });
        expect(await startMachine(address, deps)).toBe(1);
        expect(calls).toEqual(['portTaken', 'askRunningMachine']);
        expect(lines[0]).toStartWith('A Ruimte machine is already running on port 4210 (version 0.4.0, as the background service).');
    });

    test('a port taken in between is caught at the listen', async () => {
        const inUse = Object.assign(new Error('Failed to start server. Is port 4210 in use?'), { code: 'EADDRINUSE' });
        const { deps, calls, lines } = fakes({ start: () => Promise.reject(inUse) });
        expect(await startMachine(address, deps)).toBe(1);
        expect(calls).toEqual(['portTaken', 'holdHome', 'start', 'askRunningMachine']);
        expect(lines[0]).toStartWith('Port 4210 is in use by another program.');
    });

    test('any other failure is left to the caller', async () => {
        const failure = new Error('the home is not writable');
        const { deps } = fakes({ start: () => Promise.reject(failure) });
        await expect(startMachine(address, deps)).rejects.toBe(failure);
    });

    test('port 0 is never looked at', async () => {
        const { deps, calls } = fakes({ taken: true });
        expect(await startMachine({ ...address, port: 0 }, deps)).toBeNull();
        expect(calls).toEqual(['holdHome', 'start']);
    });

    test('a home another machine uses refuses before anything starts, and names its port and process', async () => {
        const { deps, calls, lines } = fakes({ holders: [{ pid: 812, port: 4210 }], running: { version: '0.4.0', service: true } });
        expect(await startMachine({ ...address, port: 4300 }, deps)).toBe(1);
        expect(calls).toEqual(['portTaken', 'holdHome', 'askRunningMachine']);
        expect(lines[0]).toStartWith('A Ruimte machine already uses /home/bas/.ruimte on port 4210 (process 812, version 0.4.0, as the background service).\n');
    });

    test('a daemon on its way out is waited for', async () => {
        const leaving = { pid: 812, port: 4210 };
        const { deps, calls, lines } = fakes({ holders: [leaving, leaving] });
        expect(await startMachine(address, deps)).toBeNull();
        expect(calls).toEqual(['portTaken', 'holdHome', 'askRunningMachine', 'wait', 'holdHome', 'wait', 'holdHome', 'start']);
        expect(lines).toEqual([]);
    });

    test('a process that keeps the home and never answers is refused in the end', async () => {
        const { deps, calls, lines } = fakes({ holders: Array<HomeHolder>(1000).fill({ pid: 812, port: null }) });
        expect(await startMachine(address, deps)).toBe(1);
        expect(calls).not.toContain('start');
        expect(lines).toEqual([
            '/home/bas/.ruimte is in use by process 812, which does not answer. Stop that process, or give this machine its own RUIMTE_HOME.'
        ]);
    });
});
