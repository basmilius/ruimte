import { describe, expect, test } from 'bun:test';
import { LOCAL_ENDPOINT_ID, type Endpoint } from '@/state/endpoints';
import { accountMachine, openedMachine } from '../../testing/known-machines';
import { currentPick, mergeMachines, nameOf, pickForTarget, reachLabel } from './machine-list';

function local(daemonId: string | null): Endpoint {
    return {
        id: LOCAL_ENDPOINT_ID,
        label: 'This MacBook Pro',
        httpBaseUrl: 'http://127.0.0.1:4210',
        wsBaseUrl: 'ws://127.0.0.1:4210',
        reachability: 'loopback',
        daemonId,
        daemonPublicKey: null
    };
}

describe('mergeMachines', () => {
    test('signed out, the list is this client rows with the local one first', () => {
        const entries = mergeMachines({ endpoints: [openedMachine('studio'), local('home')], accountMachines: null, showLocal: true });
        expect(entries.map((entry) => entry.id)).toEqual(['home', 'studio']);
        expect(entries.map(reachLabel)).toEqual(['This machine', 'Opened through your account']);
    });

    test('a machine on this client and on the account is one entry', () => {
        const entries = mergeMachines({
            endpoints: [local('home'), openedMachine('studio')],
            accountMachines: [accountMachine('studio'), accountMachine('home'), accountMachine('attic')],
            showLocal: true
        });
        expect(entries.map((entry) => entry.id)).toEqual(['home', 'studio', 'attic']);
        expect(entries.map(reachLabel)).toEqual(['This machine, on your account', 'On your account', 'On your account']);
        expect(entries[2]!.endpoint).toBeNull();
        expect(nameOf(entries[1]!)).toBe('Row studio');
        expect(nameOf(entries[2]!)).toBe('Account attic');
    });

    test('a row matches its machine through the daemon id', () => {
        const entries = mergeMachines({
            endpoints: [openedMachine('row-id', { daemonId: 'studio' })],
            accountMachines: [accountMachine('studio')],
            showLocal: true
        });
        expect(entries).toHaveLength(1);
        expect(entries[0]!.onAccount).toBe(true);
    });

    test('a row opened from the account says so while the account list is not there', () => {
        const opened = openedMachine('attic');
        expect(reachLabel(mergeMachines({ endpoints: [opened], accountMachines: [accountMachine('attic')], showLocal: true })[0]!)).toBe('On your account');
        expect(reachLabel(mergeMachines({ endpoints: [opened], accountMachines: null, showLocal: true })[0]!)).toBe('Opened through your account');
    });

    test('the web client leaves out its local row but keeps that machine from the account', () => {
        const entries = mergeMachines({ endpoints: [local('home'), openedMachine('studio')], accountMachines: [accountMachine('home')], showLocal: false });
        expect(entries.map((entry) => entry.id)).toEqual(['studio', 'home']);
        expect(entries[1]?.endpoint).toBeNull();
    });
});

describe('what the Account pane shows', () => {
    const entries = mergeMachines({ endpoints: [local('home'), openedMachine('studio')], accountMachines: [accountMachine('attic')], showLocal: true });
    const remoteOnly = mergeMachines({ endpoints: [local('home'), openedMachine('studio')], accountMachines: [accountMachine('attic')], showLocal: false });

    test('opens on the account, never on a machine', () => {
        expect(currentPick(null, entries)).toEqual({ kind: 'account' });
        expect(currentPick(null, remoteOnly)).toEqual({ kind: 'account' });
    });

    test('keeps a pick while its machine is listed, and lets go of one that was forgotten', () => {
        expect(currentPick({ kind: 'machine', id: 'studio' }, entries)).toEqual({ kind: 'machine', id: 'studio' });
        expect(currentPick({ kind: 'machine', id: 'gone' }, entries)).toEqual({ kind: 'account' });
        expect(currentPick({ kind: 'account' }, entries)).toEqual({ kind: 'account' });
    });

    test('keeps the pick of this computer only while it is offered', () => {
        expect(currentPick({ kind: 'this-computer' }, remoteOnly, true)).toEqual({ kind: 'this-computer' });
        expect(currentPick({ kind: 'this-computer' }, remoteOnly, false)).toEqual({ kind: 'account' });
        expect(currentPick(null, remoteOnly, true)).toEqual({ kind: 'account' });
    });

    test('a search result lands on the account, on this machine, or on the machine picked', () => {
        expect(pickForTarget('machines.thisComputer', remoteOnly, null)).toEqual({ kind: 'this-computer' });
        const studio = entries[1]!;
        const attic = entries[2]!;
        expect(pickForTarget('machines.add', entries, studio)).toEqual({ kind: 'account' });
        expect(pickForTarget('machines.machine.broker', entries, studio)).toEqual({ kind: 'machine', id: 'studio' });
        expect(pickForTarget('machines.machine.broker', entries, attic)).toEqual({ kind: 'machine', id: 'home' });
        expect(pickForTarget('machines.machine.broker', remoteOnly, null)).toEqual({ kind: 'machine', id: 'studio' });
        // Without a pick, the Storage of a window on another machine is that machine's, not this one's.
        expect(pickForTarget('machines.machine.storage.output', entries, null, studio.endpoint!.id)).toEqual({ kind: 'machine', id: 'studio' });
        expect(pickForTarget('machines.machine.storage.output', entries, null)).toEqual({ kind: 'machine', id: 'home' });
        expect(pickForTarget(`machines.machine.storage.output:${studio.endpoint!.id}`, entries, null)).toEqual({ kind: 'machine', id: 'studio' });
        // The Access tab a new client's toast opens names its machine, whatever is picked.
        expect(pickForTarget(`machines.machine.access:${studio.endpoint!.id}`, entries, attic)).toEqual({ kind: 'machine', id: 'studio' });
        expect(pickForTarget('machines.machine.keepRunning', entries, studio)).toEqual({ kind: 'machine', id: 'home' });
        expect(pickForTarget('machines.machine.keepRunning', remoteOnly, null)).toBeNull();
        expect(pickForTarget('machines.machine.stopRunning', entries, studio)).toEqual({ kind: 'machine', id: 'home' });
        expect(pickForTarget('machines.machine.direct', entries, studio)).toEqual({ kind: 'machine', id: 'home' });
        expect(pickForTarget('machines.machine.localServers', entries, studio)).toEqual({ kind: 'machine', id: 'home' });
        expect(pickForTarget('machines.machine.usageStats', entries, null, studio.endpoint!.id)).toEqual({ kind: 'machine', id: 'home' });
        expect(pickForTarget('appearance.theme', entries, studio)).toBeNull();
    });
});
