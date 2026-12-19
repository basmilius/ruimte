import { expect, test } from 'bun:test';
import type { BrowserControlChanged, BrowserControlState as Snapshot } from '@ruimte/contracts';
import { FakeMachine } from '../../testing/fake-machine';
import { BrowserControlState, controlKey } from './control-state';

const PROJECT = 'project';
const TARGET = { projectId: PROJECT, kind: 'node', id: 'page' } as const;
const ALLOWED: BrowserControlChanged = { version: 1, target: TARGET, enabled: true, status: 'enabled', generation: 'allowed' };

function snapshot(...targets: BrowserControlChanged[]): Snapshot {
    return { version: 1, projectId: PROJECT, targets };
}

function ready(control: BrowserControlState): Promise<void> {
    if (control.store.getState().phase === 'ready') {
        return Promise.resolve();
    }
    return new Promise((resolve) => {
        const off = control.store.subscribe((state) => {
            if (state.phase === 'ready') {
                off();
                resolve();
            }
        });
    });
}

test('reconnect discards the old snapshot, waits for the project hold, and applies scoped events over the new snapshot', async () => {
    const machine = new FakeMachine();
    const previous = Promise.withResolvers<Snapshot>();
    machine.answer('browser.controlState', () => previous.promise);
    let hold = Promise.resolve();
    const control = new BrowserControlState(
        machine,
        PROJECT,
        () => hold,
        () => undefined
    );
    const release = control.retain();
    try {
        await Promise.resolve();
        expect(machine.requests('browser.controlState')).toHaveLength(1);
        machine.drop();
        expect(control.store.getState().phase).toBe('offline');
        const reopened = Promise.withResolvers<void>();
        const response = Promise.withResolvers<Snapshot>();
        hold = reopened.promise;
        machine.answer('browser.controlState', () => response.promise);
        machine.reopen();
        await Promise.resolve();
        expect(machine.requests('browser.controlState')).toHaveLength(1);
        previous.resolve(snapshot(ALLOWED));
        reopened.resolve();
        await Promise.resolve();
        expect(control.store.getState().rows.size).toBe(0);
        const inUse = { ...ALLOWED, status: 'in-use', agentName: 'Codex' } as const;
        machine.emit('browser.controlChanged', inUse);
        machine.emit('browser.controlChanged', { ...inUse, target: { ...TARGET, projectId: 'other' } });
        response.resolve(snapshot(ALLOWED));
        await ready(control);
        expect([...control.store.getState().rows.values()]).toEqual([inUse]);
    } finally {
        release();
    }
});

test('default refusal, page replacement and stale generations send no enable request', async () => {
    const machine = new FakeMachine();
    machine.answer('browser.controlState', () => snapshot());
    let pageId: string | undefined;
    const control = new BrowserControlState(
        machine,
        PROJECT,
        () => Promise.resolve(),
        () => (pageId ? { pageId, route: 'local', stop() {} } : undefined)
    );
    const release = control.retain();
    try {
        await ready(control);
        expect(control.store.getState().rows.has(controlKey(TARGET))).toBe(false);
        await expect(control.set(TARGET, null, { pageId: 'first', route: 'local' })).rejects.toMatchObject({ code: 'browser-control-holder' });
        pageId = 'replacement';
        await expect(control.set(TARGET, null, { pageId: 'first', route: 'local' })).rejects.toMatchObject({ code: 'browser-control-holder' });
        machine.emit('browser.controlChanged', { ...ALLOWED, enabled: false, status: 'disabled', generation: 'new' });
        await expect(control.set(TARGET, null, { pageId, route: 'local' })).rejects.toMatchObject({ code: 'browser-control-stale' });
        expect(machine.requests('browser.controlSet')).toEqual([]);
    } finally {
        release();
    }
});

test('stop all halts local pages before asking the machine to clear permissions, including closed pages', async () => {
    const machine = new FakeMachine();
    const closed: BrowserControlChanged = { ...ALLOWED, status: 'unavailable', target: { ...TARGET, kind: 'view', id: 'closed' } };
    machine.answer('browser.controlState', () => snapshot(ALLOWED, closed));
    const reply = Promise.withResolvers<Snapshot>();
    const steps: string[] = [];
    machine.answer('browser.controlSet', () => {
        steps.push('request');
        return reply.promise;
    });
    const control = new BrowserControlState(
        machine,
        PROJECT,
        () => Promise.resolve(),
        (id) => (id === TARGET.id ? { pageId: 'page-instance', route: 'local', stop: () => void steps.push('local stop') } : undefined)
    );
    const release = control.retain();
    try {
        await ready(control);
        const stopping = control.stopAll();
        expect(control.store.getState().pending).toBe('all');
        expect(steps).toEqual(['local stop', 'request']);
        expect(machine.requests('browser.controlSet')).toEqual([{ version: 1, projectId: PROJECT, stopAll: true }]);
        reply.resolve(snapshot());
        await stopping;
        expect(control.store.getState().rows.size).toBe(0);
    } finally {
        release();
    }
});

test('a disconnect while stopping cannot look like confirmation', async () => {
    const machine = new FakeMachine();
    machine.answer('browser.controlState', () => snapshot(ALLOWED));
    const reply = Promise.withResolvers<Snapshot>();
    machine.answer('browser.controlSet', () => reply.promise);
    const control = new BrowserControlState(
        machine,
        PROJECT,
        () => Promise.resolve(),
        () => undefined
    );
    const release = control.retain();
    try {
        await ready(control);
        const stopping = control.set(TARGET, ALLOWED.generation);
        machine.drop();
        reply.resolve(snapshot());
        await expect(stopping).rejects.toMatchObject({ code: 'disconnected' });
        expect(control.store.getState()).toMatchObject({ phase: 'offline', pending: null });
    } finally {
        release();
    }
});
