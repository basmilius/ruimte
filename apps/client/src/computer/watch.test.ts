import { afterEach, describe, expect, test } from 'bun:test';
import type { ComputerAppGrants } from '@ruimte/contracts';
import { useComputer } from '@/computer/computer';
import { FakeMachine } from '../../testing/fake-machine';
import { FakePool } from '../../testing/fake-pool';
import { settleAll } from '../../testing/settle';
import { startComputerWatch } from './watch';

const EMPTY: ComputerAppGrants = { always: [], terminals: [], thisTime: [] };

function machineWith(grants: ComputerAppGrants): FakeMachine {
    const machine = new FakeMachine();
    machine.answer('computer.grants', () => grants);

    return machine;
}

const stops: (() => void)[] = [];
afterEach(() => {
    stops.splice(0).forEach((stop) => stop());
});

describe('the grants of a machine', () => {
    test('are asked for once the socket is open, and follow every change the machine tells', async () => {
        const link = machineWith({ ...EMPTY, always: [{ name: 'TextEdit', bundleId: 'com.example.textedit', at: 1 }] });
        stops.push(startComputerWatch(new FakePool({ 'machine-1': link })));
        await settleAll();
        expect(useComputer.getState().grants['machine-1']?.always.map((entry) => entry.name)).toEqual(['TextEdit']);

        link.emit('computer.grants', EMPTY);
        expect(useComputer.getState().grants['machine-1']).toEqual(EMPTY);
    });

    test('are forgotten with the socket', async () => {
        const link = machineWith(EMPTY);
        stops.push(startComputerWatch(new FakePool({ 'machine-2': link })));
        await settleAll();
        expect(useComputer.getState().grants['machine-2']).toEqual(EMPTY);
        stops.pop()?.();
        expect(useComputer.getState().grants['machine-2']).toBeUndefined();
    });
});
