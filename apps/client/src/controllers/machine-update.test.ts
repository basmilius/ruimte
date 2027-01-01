import { describe, expect, test } from 'bun:test';
import type { UpdateState } from '@/desktop/bridge';
import { FakeMachine } from '../../testing/fake-machine';
import { FakePool } from '../../testing/fake-pool';
import { machineReportOf, startMachineUpdate } from './machine-update';

function shellAt(initial: UpdateState) {
    const calls: string[] = [];
    let state = initial;
    return {
        calls,
        set(next: UpdateState) {
            state = next;
        },
        shell: {
            state: () => state,
            download: async () => {
                calls.push('download');
            },
            install: () => calls.push('install')
        }
    };
}

test('a step this wire does not know tells the machine nothing', () => {
    expect(machineReportOf({ status: 'paused' as UpdateState['status'], currentVersion: '1.0.0' })).toBeNull();
});

describe('startMachineUpdate', () => {
    test('reports to the local machine only, on open and on every step', () => {
        const local = new FakeMachine();
        const other = new FakeMachine();
        const { shell } = shellAt({ status: 'current', currentVersion: '1.0.0' });
        const machine = startMachineUpdate(shell, new FakePool({ local, other }));
        machine.apply({ status: 'available', currentVersion: '1.0.0', version: '1.1.0' });
        expect(local.sent).toEqual([
            { type: 'endpoint.reportUpdate', payload: { status: 'current', currentVersion: '1.0.0' } },
            { type: 'endpoint.reportUpdate', payload: { status: 'available', currentVersion: '1.0.0', version: '1.1.0' } }
        ]);
        expect(other.sent).toEqual([]);
        machine.stop();
    });

    test('an install the machine hands back installs a ready update at once', () => {
        const local = new FakeMachine();
        const { shell, calls } = shellAt({ status: 'ready', currentVersion: '1.0.0', version: '1.1.0' });
        startMachineUpdate(shell, new FakePool({ local }));
        local.emit('endpoint.updateInstall', {});
        expect(calls).toEqual(['install']);
    });

    test('one not yet downloaded downloads first and installs once it is ready', () => {
        const local = new FakeMachine();
        const { shell, calls, set } = shellAt({ status: 'available', currentVersion: '1.0.0', version: '1.1.0' });
        const machine = startMachineUpdate(shell, new FakePool({ local }));
        local.emit('endpoint.updateInstall', {});
        expect(calls).toEqual(['download']);
        const ready: UpdateState = { status: 'ready', currentVersion: '1.0.0', version: '1.1.0' };
        set(ready);
        machine.apply(ready);
        machine.apply(ready);
        expect(calls).toEqual(['download', 'install']);
    });

    test('a download that fails leaves the next ready to a person', () => {
        const local = new FakeMachine();
        const { shell, calls } = shellAt({ status: 'downloading', currentVersion: '1.0.0', percent: 10 });
        const machine = startMachineUpdate(shell, new FakePool({ local }));
        local.emit('endpoint.updateInstall', {});
        machine.apply({ status: 'error', currentVersion: '1.0.0', error: 'offline' });
        machine.apply({ status: 'ready', currentVersion: '1.0.0', version: '1.1.0' });
        expect(calls).toEqual([]);
    });
});
