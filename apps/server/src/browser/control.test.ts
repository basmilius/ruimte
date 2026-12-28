import { afterEach, describe, expect, jest, mock, test } from 'bun:test';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BrowserControlHold, BrowserControlTarget } from '@ruimte/contracts';
import type { ClientConnection, SessionEvent } from '../wire.ts';
import { BrowserControlChannel } from './control-channel.ts';
import { BrowserControlStore, type BrowserControlPermission } from './control-store.ts';
import { BrowserControl } from './control.ts';
import { BrowserDriver } from './drive.ts';
import { BrowserPages } from './pages.ts';

const target: BrowserControlTarget = { projectId: 'project', kind: 'node', id: 'node' };
const hold: BrowserControlHold = { version: 1, target, pageId: 'page', route: 'local', partition: 'persist:ruimte' };
const enable = { version: 1, enabled: true, target, pageId: hold.pageId, route: hold.route, expectedGeneration: null } as const;

const temporary: string[] = [];
afterEach(async () => {
    await Promise.all(temporary.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

async function home(): Promise<string> {
    const path = await mkdtemp(join(tmpdir(), 'ruimte-browser-control-'));
    temporary.push(path);
    return path;
}

function fixture(storage: ConstructorParameters<typeof BrowserControl>[1], saved: BrowserControlPermission[] = []) {
    const events: SessionEvent[] = [];
    const otherEvents: SessionEvent[] = [];
    const holder: ClientConnection = { id: 'desktop', access: { sessionId: null, reachability: 'loopback', desktop: true }, send() {} };
    const other: ClientConnection = { ...holder, id: 'other' };
    const direct: ClientConnection = { ...holder, id: 'phone', access: { sessionId: 'account-device', reachability: 'lan', direct: true } };
    const scope = { location: 'private-canvas' as string | null, owner: 'owner', holders: new Set([holder.id, other.id, direct.id]) };
    const control = new BrowserControl(
        {
            holds: (clientId, projectId) => scope.holders.has(clientId) && projectId === target.projectId,
            location: (candidate) =>
                candidate.projectId === target.projectId && candidate.kind === target.kind && candidate.id === target.id ? scope.location : null,
            owner: async () => scope.owner,
            ownsSession: async (id) => id === 'account-device'
        },
        storage,
        saved
    );
    control.connect(holder, (event) => events.push(event));
    control.connect(other, (event) => otherEvents.push(event));
    return { control, holder, other, direct, scope, events, otherEvents };
}

const memory = { load: async () => [], replace: async () => {} };

describe('browser control', () => {
    test('restores a permission for a fresh holder after restart and stops it from another device while unavailable', async () => {
        const path = await home();
        const storage = new BrowserControlStore(path, 'machine');
        const original = fixture(storage);
        await original.control.hold(original.holder, target.id, hold);
        const first = await original.control.set(original.holder, enable);
        const previous = await original.control.recipient(target);
        expect(first.targets).toMatchObject([{ status: 'enabled', generation: previous?.binding.generation }]);
        expect(await new BrowserControlStore(path, 'another-machine').load()).toEqual([]);
        const saved = await storage.load();
        expect(saved).toEqual([{ target, owner: 'owner', location: 'private-canvas', route: 'local', partition: 'persist:ruimte' }]);

        const restarted = fixture(storage, saved);
        expect(await restarted.control.recipient(target)).toBeNull();
        expect((await restarted.control.state(restarted.holder, target.projectId)).targets).toMatchObject([{ status: 'unavailable' }]);
        await restarted.control.hold(restarted.holder, target.id, { ...hold, pageId: 'reopened' });
        const fresh = await restarted.control.recipient(target);
        expect(fresh?.binding.pageId).toBe('reopened');
        expect(fresh?.binding.generation).not.toBe(previous?.binding.generation);

        restarted.control.detachAll(restarted.holder.id);
        expect(await restarted.control.recipient(target)).toBeNull();
        await restarted.control.set(restarted.direct, { version: 1, projectId: target.projectId, stopAll: true });
        expect(await storage.load()).toEqual([]);
        await restarted.control.hold(restarted.holder, target.id, hold);
        expect(await restarted.control.recipient(target)).toBeNull();
    });

    test('rejects forged identities, unrelated project holders and second page instances', async () => {
        const { control, holder, other, direct, scope } = fixture(memory);
        await expect(control.hold({ ...holder, access: undefined }, target.id, hold)).rejects.toMatchObject({ code: 'forbidden' });
        await expect(control.hold({ ...holder, access: { sessionId: null, reachability: 'loopback' } }, target.id, hold)).rejects.toMatchObject({
            code: 'forbidden'
        });
        await expect(control.hold(direct, target.id, hold)).rejects.toMatchObject({ code: 'forbidden' });
        await expect(control.hold(holder, 'other', hold)).rejects.toMatchObject({ code: 'forbidden' });
        await expect(control.hold(holder, target.id, { ...hold, partition: 'preview' })).rejects.toMatchObject({ code: 'forbidden' });
        await expect(control.hold(holder, target.id, { ...hold, target: { ...target, kind: 'view' } })).rejects.toMatchObject({ code: 'forbidden' });
        await expect(control.state(holder, 'other-project')).rejects.toMatchObject({ code: 'forbidden' });
        await expect(control.state({ ...direct, access: { sessionId: 'unknown', reachability: 'lan', direct: true } }, target.projectId)).rejects.toMatchObject(
            { code: 'forbidden' }
        );
        await expect(control.set(holder, enable)).rejects.toMatchObject({ code: 'forbidden' });

        await control.hold(holder, target.id, hold);
        await expect(control.set(other, enable)).rejects.toMatchObject({ code: 'forbidden' });
        await expect(control.set(holder, { ...enable, route: 'other-route' })).rejects.toMatchObject({ code: 'forbidden' });
        await control.set(holder, enable);
        await expect(control.hold(other, target.id, { ...hold, pageId: 'second' })).rejects.toMatchObject({ code: 'forbidden' });
        expect((await control.recipient(target))?.clientId).toBe(holder.id);
        scope.holders.delete(holder.id);
        control.releaseProject(holder.id, target.projectId);
        expect(await control.recipient(target)).toBeNull();
    });

    test('routes messages to one holder and rejects stale generations and late messages', async () => {
        const { control, holder, other, direct, events, otherEvents } = fixture(memory);
        await control.hold(holder, target.id, hold);
        await control.set(holder, enable);
        const active = (await control.recipient(target))!;
        const binding = active.binding;
        const revoked: string[] = [];
        control.onRevoked((recipient) => revoked.push(recipient.binding.generation));
        expect(await control.send(active, { event: 'browser.controlPorts', payload: { binding, seq: 1, reservedPorts: [4210] } })).toBe(true);
        expect(events.at(-1)).toMatchObject({ event: 'browser.controlPorts', payload: { binding } });
        expect(otherEvents.map(({ event }) => event)).toEqual(['browser.controlChanged']);
        const event = { binding, seq: 2, method: 'Page.loadEventFired', params: {} };
        await expect(control.incoming(holder, event)).rejects.toMatchObject({ code: 'forbidden' });
        control.receiveWith(() => true);
        await control.incoming(holder, event);
        await expect(control.incoming(other, event)).rejects.toMatchObject({ code: 'forbidden' });
        await expect(control.incoming(holder, { ...event, binding: { ...binding, pageId: 'forged' } })).rejects.toMatchObject({ code: 'forbidden' });

        const disabled = await control.set(direct, { version: 1, target, enabled: false, expectedGeneration: binding.generation });
        expect(disabled.targets).toMatchObject([{ status: 'revoking' }]);
        expect(revoked).toEqual([binding.generation]);
        expect(events).toContainEqual({ event: 'browser.controlClose', payload: { binding, seq: 0 } });
        expect(() => control.closed(other, binding, 0)).toThrow();
        control.closed(holder, binding, 0);
        expect((await control.state(holder, target.projectId)).targets).toMatchObject([{ status: 'disabled' }]);
        expect(() => control.closed(holder, binding, 0)).toThrow();
        await expect(control.set(holder, enable)).rejects.toMatchObject({ code: 'browser-control-stale' });
        expect(await control.send(active, { event: 'browser.controlPorts', payload: { binding, seq: 3, reservedPorts: [] } })).toBe(false);
        await control.set(holder, { ...enable, expectedGeneration: disabled.targets[0]!.generation });
        await expect(control.incoming(holder, event)).rejects.toMatchObject({ code: 'forbidden' });
        const next = (await control.recipient(target))!.binding;
        await control.close(holder, next, 10);
        expect(events.at(-1)).toEqual({ event: 'browser.controlClosed', payload: { binding: next, seq: 10 } });
        expect(await control.recipient(target)).toBeNull();
    });

    test.each([false, true])('holds a failed cleanup until an explicit stop succeeds (already revoking: %s)', async (alreadyRevoking) => {
        const replace = mock(memory.replace);
        const { control, holder, other, direct, events } = fixture({ ...memory, replace });
        await control.hold(holder, target.id, hold);
        await control.set(holder, enable);
        const channel = new BrowserControlChannel(control, () => [4210]);
        const onClose = mock(() => {});
        const reservation = await channel.reserve(target, 'Codex', { onClose });
        const { binding } = reservation;
        if (alreadyRevoking) {
            await control.set(direct, { version: 1, target, enabled: false, expectedGeneration: binding.generation });
        }
        await expect(control.close(other, binding, 0)).rejects.toMatchObject({ code: 'forbidden' });
        await expect(control.close(holder, { ...binding, pageId: 'forged' }, 0)).rejects.toMatchObject({ code: 'forbidden' });
        await control.close(holder, binding, 0);
        expect(onClose).toHaveBeenCalledTimes(1);
        await expect(reservation.drive({ method: 'Page.enable', params: {} })).rejects.toMatchObject({ code: 'browser-control-unavailable' });
        expect(events.some(({ event }) => event === 'browser.controlClosed')).toBe(false);
        expect(() => control.closed(holder, binding, 0)).toThrow();
        expect(replace).toHaveBeenLastCalledWith([], true);

        await control.hold(holder, target.id, hold);
        expect(await control.recipient(target)).toBeNull();
        const revoking = (await control.state(direct, target.projectId)).targets[0]!;
        expect(revoking).toMatchObject({ status: 'revoking', enabled: false });
        await expect(control.set(holder, { ...enable, expectedGeneration: revoking.generation })).rejects.toMatchObject({ code: 'forbidden' });
        await control.set(direct, { version: 1, projectId: target.projectId, stopAll: true });
        expect(events.at(-1)).toEqual({ event: 'browser.controlClose', payload: { binding, seq: 0 } });
        await control.close(holder, binding, 0);
        expect(() => control.closed(holder, binding, 0)).toThrow();
        await control.set(direct, { version: 1, projectId: target.projectId, stopAll: true });
        control.closed(holder, binding, 0);
        const recovered = (await control.state(holder, target.projectId)).targets[0]!;
        expect(recovered).toMatchObject({ status: 'disabled', enabled: false });
        expect(await control.recipient(target)).toBeNull();
        await control.set(holder, { ...enable, expectedGeneration: recovered.generation });
        const next = (await control.recipient(target))!.binding;
        expect(next.generation).not.toBe(binding.generation);
        await control.close(holder, next, 0);
        control.detachAll(holder.id);
        await control.hold(other, target.id, { ...hold, pageId: 'other-page' });
        expect(await control.recipient(target)).toBeNull();
        expect((await control.state(direct, target.projectId)).targets).toMatchObject([{ status: 'revoking', enabled: false }]);
    });

    test('revokes a permission on a share change even if the original target returns before disk work', async () => {
        const storage = new BrowserControlStore(await home(), 'machine');
        const { control, holder, scope } = fixture(storage);
        await control.hold(holder, target.id, hold);
        await control.set(holder, enable);
        scope.location = 'shared-canvas';
        const reconciled = control.reconcile(target.projectId);
        scope.location = 'private-canvas';
        expect(await control.recipient(target)).toBeNull();
        await reconciled;
        expect(await storage.load()).toEqual([]);
    });

    test('denies a changed owner and discards grants from another account', async () => {
        const storage = new BrowserControlStore(await home(), 'machine');
        const { control, holder, scope } = fixture(storage);
        await control.hold(holder, target.id, hold);
        await control.set(holder, enable);
        scope.owner = 'other-owner';
        expect(await control.recipient(target)).toBeNull();
        await control.ownerChanged(true);
        expect(await storage.load()).toEqual([]);
    });

    test('retries failed revocation without allowing any late operation', async () => {
        let failures = 0;
        const storage = {
            ...memory,
            async replace(_permissions: readonly BrowserControlPermission[], revoke: boolean) {
                if (revoke && failures++ === 0) {
                    throw new Error('disk unavailable');
                }
            }
        };
        const { control, holder, direct } = fixture(storage);
        await control.hold(holder, target.id, hold);
        await control.set(holder, enable);
        control.detachAll(holder.id);
        const stop = { version: 1, projectId: target.projectId, stopAll: true } as const;
        await expect(control.set(direct, stop)).rejects.toThrow('disk unavailable');
        expect(await control.recipient(target)).toBeNull();
        await control.set(direct, stop);
        expect(failures).toBe(2);
    });

    test('a change in route or partition revokes an existing grant', async () => {
        for (const change of [{ route: 'other-route' }, { partition: 'preview' }]) {
            const storage = new BrowserControlStore(await home(), 'machine');
            const { control, holder } = fixture(storage);
            await control.hold(holder, target.id, hold);
            await control.set(holder, enable);
            await expect(control.hold(holder, target.id, { ...hold, ...change })).rejects.toMatchObject({ code: 'forbidden' });
            expect(await control.recipient(target)).toBeNull();
            expect(await storage.load()).toEqual([]);
        }
    });

    test('a failed replacement cannot restore the snapshot from before revocation', async () => {
        const path = await home();
        const file = new BrowserControlStore(path, 'machine');
        const { control, holder } = fixture(file);
        await control.hold(holder, target.id, hold);
        await control.set(holder, enable);
        const [permission] = await file.load();
        const failing = new BrowserControlStore(path, 'machine', async () => {
            throw new Error('write failed');
        });
        const remaining = { ...permission!, target: { ...target, id: 'other' } };
        await expect(failing.replace([remaining], true)).rejects.toThrow('write failed');
        expect(await file.load()).toEqual([]);
    });

    test('ignores malformed and unsupported snapshots', async () => {
        const path = await home();
        const directory = join(path, 'browser-control');
        await mkdir(directory);
        const file = join(directory, 'permissions.json');
        const storage = new BrowserControlStore(path, 'machine');
        await writeFile(file, '{');
        expect(await storage.load()).toEqual([]);
        await writeFile(file, JSON.stringify({ version: 999, machineId: 'machine', permissions: [] }));
        expect(await storage.load()).toEqual([]);
    });
});

describe('controlled browser delivery', () => {
    test('a machine page and a legacy page report cannot grant agent access or serve as a fallback', async () => {
        const replace = mock(async () => {});
        const { control, holder, direct } = fixture({ ...memory, replace });
        const pages = new BrowserPages();
        const state = {
            browserId: target.id,
            url: 'https://private.example',
            title: 'Private page',
            loading: false,
            canGoBack: false,
            canGoForward: false,
            error: null
        };
        pages.hold(holder.id, state);
        const manager = {
            drive: mock(async () => state),
            capture: mock(async () => new Uint8Array([1, 2, 3])),
            text: mock(async () => 'Private text'),
            pageErrors: mock(() => null)
        };
        const driver = new BrowserDriver('/unused', manager, pages, control, new BrowserControlChannel(control, () => []));
        for (const client of [direct, holder]) {
            await expect(control.set(client, enable)).rejects.toMatchObject({
                code: 'forbidden',
                message: 'Agent control requires a verified desktop browser page. Pages streamed from the machine are unsupported.'
            });
        }
        expect(replace).not.toHaveBeenCalled();
        expect((await control.state(direct, target.projectId)).targets).toEqual([]);
        await expect(driver.reserve(target, 'Codex')).rejects.toMatchObject({ code: 'browser-control-unavailable' });
        for (const action of [{ kind: 'state' }, { kind: 'go', url: 'https://example.com' }, { kind: 'text' }, { kind: 'shot' }] as const) {
            expect(await driver.driveControlled(target, action)).toBeNull();
        }
        expect(await driver.drive(target.id, { kind: 'state' })).toBeNull();
        expect(await driver.read(target.id)).toBeNull();
        expect(await driver.shot(target.id)).toBeNull();
        expect(manager.drive).not.toHaveBeenCalled();
        expect(manager.capture).not.toHaveBeenCalled();
        expect(manager.text).not.toHaveBeenCalled();
        expect(manager.pageErrors).not.toHaveBeenCalled();
    });

    test('reserves one holder, rejects forged replies and withdraws pending actions on revocation', async () => {
        const { control, holder, other, direct, events, otherEvents } = fixture(memory);
        const pages = new BrowserPages();
        const legacy: SessionEvent[] = [];
        const otherLegacy: SessionEvent[] = [];
        pages.subscribe(holder.id, (event) => legacy.push(event));
        pages.subscribe(other.id, (event) => otherLegacy.push(event));
        const state = { browserId: target.id, url: 'https://example.com', title: '', loading: false, canGoBack: false, canGoForward: false, error: null };
        pages.hold(holder.id, state, hold);
        pages.hold(other.id, { ...state, url: 'https://other.example' });
        control.onRevoked((recipient) => pages.revoke(recipient));
        let currentPorts = [4210];
        const channel = new BrowserControlChannel(control, () => currentPorts);
        const manager = { drive: mock(async () => null), capture: mock(async () => null), text: mock(async () => null), pageErrors: mock(() => null) };
        const driver = new BrowserDriver('/unused', manager, pages, control, channel);
        await control.hold(holder, target.id, hold);
        await control.set(holder, enable);
        const first = (await control.recipient(target))!;

        const driving = driver.driveControlled(target, { kind: 'back' }, first);
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        expect(legacy.map(({ event }) => event)).toEqual(['browser.drive']);
        expect(otherLegacy).toEqual([]);
        expect(manager.drive).not.toHaveBeenCalled();
        await expect(driver.reserve(target, 'Codex')).rejects.toMatchObject({ code: 'browser-control-busy' });
        const ask = legacy[0]!;
        if (ask.event !== 'browser.drive') {
            throw new Error('Expected a browser drive message');
        }
        pages.settle(holder.id, { askId: ask.payload.askId, state }, (recipient) => control.isCurrent(recipient));
        expect(await driving).toEqual({ state });

        const received: string[] = [];
        const reservation = await driver.reserve(target, 'Codex', {
            expectedGeneration: first.binding.generation,
            onEvent: ({ method }) => received.push(method)
        });
        expect((await control.state(holder, target.projectId)).targets).toMatchObject([{ status: 'in-use', agentName: 'Codex' }]);
        expect(await driver.driveControlled(target, { kind: 'state' }, first)).toEqual({ state });
        expect(legacy).toHaveLength(1);
        await expect(driver.driveControlled(target, { kind: 'reload' }, first)).rejects.toMatchObject({ code: 'browser-control-busy' });
        currentPorts = [4210, 4317];
        const command = reservation.drive({ method: 'Page.enable', params: {} });
        const rejected = command.catch((error: unknown) => error);
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        expect(events.at(-2)).toMatchObject({ event: 'browser.controlPorts', payload: { reservedPorts: [4210, 4317] } });
        const dispatched = events.at(-1)!;
        if (dispatched.event !== 'browser.controlCommand') {
            throw new Error('Expected a browser control command');
        }
        const { binding, requestId, seq } = dispatched.payload;
        expect(otherEvents.some(({ event }) => event === 'browser.controlCommand' || event === 'browser.controlPorts')).toBe(false);
        const spontaneous = { binding, seq: 1, method: 'Page.loadEventFired', params: {} };
        await control.incoming(holder, spontaneous);
        await expect(control.incoming(holder, spontaneous)).rejects.toMatchObject({ code: 'forbidden' });
        expect(received).toEqual(['Page.loadEventFired']);
        const reply = { binding, requestId, seq, result: {} };
        await expect(control.incoming(other, reply)).rejects.toMatchObject({ code: 'forbidden' });
        await expect(control.incoming(holder, { ...reply, requestId: 'forged' })).rejects.toMatchObject({ code: 'forbidden' });
        const disabled = await control.set(direct, { version: 1, enabled: false, target, expectedGeneration: binding.generation });
        expect(await rejected).toMatchObject({ code: 'browser-control-unavailable' });
        expect(disabled.targets).toMatchObject([{ status: 'revoking' }]);
        control.closed(holder, binding, 0);
        await control.set(holder, { ...enable, expectedGeneration: disabled.targets[0]!.generation });
        await expect(control.incoming(holder, reply)).rejects.toMatchObject({ code: 'forbidden' });
        await expect(driver.reserve(target, 'Codex', { expectedGeneration: binding.generation })).rejects.toMatchObject({
            code: 'browser-control-unavailable'
        });
        control.detachAll(holder.id);
    });

    test('delivers a matching reply once and cancels the next ask when its connection is removed', async () => {
        const { control, holder, events } = fixture(memory);
        await control.hold(holder, target.id, hold);
        await control.set(holder, enable);
        const channel = new BrowserControlChannel(control, () => [4210]);
        const closed = mock(() => {});
        const reservation = await channel.reserve(target, 'Codex', { onClose: closed });
        const command = reservation.drive({ method: 'Page.enable', params: {} });
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        const dispatched = events.at(-1)!;
        if (dispatched.event !== 'browser.controlCommand') {
            throw new Error('Expected a browser control command');
        }
        const { binding, requestId, seq } = dispatched.payload;
        const reply = { binding, requestId, seq, result: {} };
        await control.incoming(holder, reply);
        expect(await command).toEqual(reply);
        await expect(control.incoming(holder, reply)).rejects.toMatchObject({ code: 'forbidden' });

        const next = reservation.drive({ method: 'Page.enable', params: {} });
        const rejected = next.catch((error: unknown) => error);
        control.detachAll(holder.id);
        expect(await rejected).toMatchObject({ code: 'browser-control-unavailable' });
        expect(closed).toHaveBeenCalledTimes(1);
        expect(await control.recipient(target)).toBeNull();
    });

    test('expires an unrefreshed binding and rejects a reply received at its command deadline', async () => {
        jest.setSystemTime(1_000);
        try {
            const { control, holder, events } = fixture(memory);
            await control.hold(holder, target.id, hold);
            await control.set(holder, enable);
            const first = (await control.recipient(target))!;
            const channel = new BrowserControlChannel(control, () => [4210]);
            const reservation = await channel.reserve(target, 'Codex');
            const command = reservation.drive({ method: 'Page.enable', params: {} });
            const rejected = command.catch((error: unknown) => error);
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
            const dispatched = events.at(-1)!;
            if (dispatched.event !== 'browser.controlCommand') {
                throw new Error('Expected a browser control command');
            }
            const { binding, requestId, seq, deadline } = dispatched.payload;
            jest.setSystemTime(7_000);
            await control.hold(holder, target.id, hold);
            jest.setSystemTime(13_000);
            await control.hold(holder, target.id, hold);
            jest.setSystemTime(deadline);
            expect(await control.recipient(target)).toBe(first);
            await expect(control.incoming(holder, { binding, requestId, seq, result: {} })).rejects.toMatchObject({ code: 'forbidden' });
            // A hold arriving after expiry cannot renew a generation even before its timer runs.
            jest.setSystemTime(21_000);
            await control.hold(holder, target.id, hold);
            expect(await rejected).toMatchObject({ code: 'browser-control-unavailable' });
            expect(await control.recipient(target)).toBeNull();
            control.closed(holder, first.binding, 0);
            expect((await control.recipient(target))?.binding.generation).not.toBe(first.binding.generation);
            control.detachAll(holder.id);
        } finally {
            jest.setSystemTime();
        }
    });
});
