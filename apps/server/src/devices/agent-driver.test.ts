import { beforeEach, describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ManualTimers } from '../computer/computer-test-helpers.ts';
import { tempHomes } from '../temp-home-test-helpers.ts';
import { AGENT_HOLD_IDLE_MS, DeviceDriver, type AgentStep, type DeviceGate } from './agent-driver.ts';
import { DeviceControl } from './control.ts';
import { nextTurn, OPEN_GATE, pngOf, ReadingBackend, RecordingBackend, SAMPLE_TREE, SIMULATOR } from './device-test-helpers.ts';
import { DeviceManager, type DeviceKeyboard } from './manager.ts';

let home: string;
let backend: RecordingBackend;
let manager: DeviceManager;
let timers: ManualTimers;
let slept: number[];
let gate: Pick<DeviceGate, 'admit'>;
let admitted: { caller: string; step: AgentStep }[];
let driver: DeviceDriver;

/* Notes each step it is asked about, then answers as the test's `gate` does. */
function notingGate() {
    return {
        admit: (device: Parameters<DeviceGate['admit']>[0], caller: string, step: AgentStep) => {
            admitted.push({ caller, step });
            return gate.admit(device, caller, step);
        },
        recheck: () => null
    };
}

const newHome = tempHomes('ruimte-device-driver-');

beforeEach(async () => {
    home = await newHome();
    backend = new RecordingBackend();
    manager = new DeviceManager([backend]);
    timers = new ManualTimers();
    slept = [];
    gate = { admit: () => null };
    admitted = [];
    driver = new DeviceDriver({
        home,
        manager,
        timers,
        sleep: async (ms) => {
            slept.push(ms);
        },
        gate: notingGate()
    });
});

const EMULATOR = { ...SIMULATOR, deviceId: 'Pixel_10_Pro', backendId: 'android', platform: 'android' as const, name: 'Pixel 10 Pro' };

describe('DeviceDriver', () => {
    test('a caller named like a path still hands files only from its own folders', () => {
        const folders = driver.pathFolders('..').filter((folder) => folder.startsWith(home));

        expect(folders).toEqual([join(home, 'attachments', '%2E%2E'), join(home, 'chats', '...visuals')]);
    });

    test('writes a shot under the home folder and counts later coordinates in its pixels', async () => {
        backend.shot = pngOf(1000, 2000);
        const shot = await driver.shot('chat-1', SIMULATOR, 'phone-node');
        expect(shot).toMatchObject({ width: 1000, height: 2000 });
        expect(shot.path.startsWith(join(home, 'screenshots', 'phone-node-'))).toBe(true);
        expect(await readFile(shot.path)).toEqual(Buffer.from(backend.shot));
        expect(driver.screen(SIMULATOR)).toEqual({ width: 1000, height: 2000 });

        await driver.tap('chat-1', SIMULATOR, { x: 250, y: 500 });
        expect(backend.source.inputs).toEqual([
            { kind: 'pointer', phase: 'down', x: 0.25, y: 0.25 },
            { kind: 'pointer', phase: 'up', x: 0.25, y: 0.25 }
        ]);
        expect(slept).toEqual([60]);
    });

    test('refuses a coordinate before any shot, and one outside the last shot', async () => {
        await expect(driver.tap('chat-1', SIMULATOR, { x: 1, y: 1 })).rejects.toMatchObject({ code: 'no-shot' });
        await driver.shot('chat-1', SIMULATOR, 'phone-node');
        await expect(driver.tap('chat-1', SIMULATOR, { x: 1206, y: 10 })).rejects.toMatchObject({ code: 'outside-shot' });
        expect(backend.source.starts).toBe(0);
    });

    test('a swipe presses, moves a frame at a time over its duration and lets go at the end', async () => {
        backend.shot = pngOf(100, 100);
        await driver.shot('chat-1', SIMULATOR, 'phone-node');
        await driver.swipe('chat-1', SIMULATOR, { x: 50, y: 80 }, { x: 50, y: 20 }, 64);
        const inputs = backend.source.inputs;
        expect(inputs[0]).toEqual({ kind: 'pointer', phase: 'down', x: 0.5, y: 0.8 });
        expect(inputs.at(-1)).toEqual({ kind: 'pointer', phase: 'up', x: 0.5, y: 0.2 });
        expect(inputs.filter((input) => input.kind === 'pointer' && input.phase === 'move')).toHaveLength(4);
        expect(inputs.at(-2)).toMatchObject({ phase: 'move', y: 0.2 });
        expect(slept).toEqual([16, 16, 16, 16]);
    });

    test('a swipe the person pauses halfway sends no move after that, and lifts the finger where it got to', async () => {
        backend.shot = pngOf(100, 100);
        const control = new DeviceControl({ timers });
        let frames = 0;
        const paused = new DeviceDriver({
            home,
            manager,
            timers,
            sleep: async () => {
                frames += 1;
                if (frames === 2) {
                    control.control(SIMULATOR, 'pause');
                }
            },
            gate: control
        });
        await paused.shot('chat-1', SIMULATOR, 'phone-node');
        await expect(paused.swipe('chat-1', SIMULATOR, { x: 50, y: 80 }, { x: 50, y: 20 }, 64)).rejects.toMatchObject({ code: 'paused' });
        const reached = { x: 0.5, y: expect.closeTo(0.65) };
        expect(backend.source.inputs).toEqual([
            { kind: 'pointer', phase: 'down', x: 0.5, y: 0.8 },
            { kind: 'pointer', phase: 'move', ...reached },
            { kind: 'pointer', phase: 'up', ...reached }
        ]);
        expect(frames).toBe(2);
    });

    test('holds a session without any client, which a client opening the device shares', async () => {
        await driver.shot('chat-1', SIMULATOR, 'phone-node');
        await driver.button('chat-1', SIMULATOR, 'home');
        expect(backend.source.starts).toBe(1);
        expect(backend.source.inputs).toEqual([{ kind: 'button', button: 'home' }]);

        const opened = await manager.open('simctl', 'ios', 'sim-1', 'client-1');
        await driver.tap('chat-1', SIMULATOR, { x: 10, y: 10 });
        expect(backend.source.starts).toBe(1);
        manager.detachAll('client-1');
        await nextTurn();
        expect(backend.source.stops).toBe(0);
        expect(opened.streamId).toStartWith('device:');
    });

    test('lets go of the device a minute after the last call, and a new call takes it again', async () => {
        await driver.shot('chat-1', SIMULATOR, 'phone-node');
        await driver.tap('chat-1', SIMULATOR, { x: 10, y: 10 });
        timers.advance(AGENT_HOLD_IDLE_MS - 1);
        await driver.tap('chat-1', SIMULATOR, { x: 10, y: 10 });
        timers.advance(AGENT_HOLD_IDLE_MS - 1);
        await nextTurn();
        expect(backend.source.stops).toBe(0);

        timers.advance(1);
        await nextTurn();
        expect(backend.source.stops).toBe(1);
        await expect(manager.input('simctl', 'sim-1', 'agent:chat-1', { kind: 'button', button: 'home' })).rejects.toMatchObject({ code: 'device-not-open' });

        await driver.tap('chat-1', SIMULATOR, { x: 10, y: 10 });
        expect(backend.source.starts).toBe(2);
    });

    test('keeps a client session running when the agent lets go', async () => {
        await manager.open('simctl', 'ios', 'sim-1', 'client-1', 'events');
        await driver.shot('chat-1', SIMULATOR, 'phone-node');
        await driver.tap('chat-1', SIMULATOR, { x: 10, y: 10 });
        driver.releaseAll();
        await nextTurn();
        expect(backend.source.stops).toBe(0);
        expect(timers.waiting).toBe(0);
        manager.detachAll('client-1');
        await nextTurn();
        expect(backend.source.stops).toBe(1);
    });

    test('passes every gesture and launch through the gate, and nothing reaches the device past a refusal', async () => {
        await driver.shot('chat-1', SIMULATOR, 'phone-node');
        gate = { admit: (device) => (device.deviceId === 'sim-1' ? { code: 'paused', message: 'The person paused this device' } : null) };
        await expect(driver.tap('chat-1', SIMULATOR, { x: 10, y: 10 })).rejects.toMatchObject({ code: 'paused' });
        await expect(driver.launch('chat-1', SIMULATOR, 'com.example.app')).rejects.toMatchObject({ code: 'paused' });
        expect(backend.source.starts).toBe(0);
        expect(backend.actions).toEqual([]);
        expect(admitted).toEqual([
            { caller: 'chat-1', step: { kind: 'shot' } },
            { caller: 'chat-1', step: { kind: 'tap', x: 10 / 1206, y: 10 / 2622 } },
            { caller: 'chat-1', step: { kind: 'launch', app: 'com.example.app' } }
        ]);
    });

    test('refuses input on a device that takes none, and says what works', async () => {
        const readOnly = { ...SIMULATOR, capabilities: { ...SIMULATOR.capabilities, input: false } };
        backend.info = readOnly;
        await driver.shot('chat-1', readOnly, 'phone-node');
        await expect(driver.tap('chat-1', readOnly, { x: 10, y: 10 })).rejects.toMatchObject({ code: 'device-input-unavailable' });
        expect(driver.abilities(readOnly)).toEqual({ shot: true, input: false, type: false, launch: true, tree: false });
        expect(driver.abilities({ ...SIMULATOR, state: 'shutdown' })).toEqual({ shot: false, input: false, type: false, launch: false, tree: false });
    });

    test('runs a tool as one step through the gate, and refuses one the device does not announce before any action', async () => {
        await driver.act('chat-1', SIMULATOR, 'set', [
            { action: 'setAppearance', value: 'dark' },
            { action: 'setStatusBar', value: 'clean' }
        ]);
        expect(admitted).toEqual([{ caller: 'chat-1', step: { kind: 'set' } }]);
        expect(backend.actions.map((action) => action.action)).toEqual(['setAppearance', 'setStatusBar']);

        const bare = { ...SIMULATOR, capabilities: { ...SIMULATOR.capabilities, tools: ['appearance'] } };
        await expect(
            driver.act('chat-1', bare, 'set', [
                { action: 'setAppearance', value: 'light' },
                { action: 'setBattery', level: 10, charging: false }
            ])
        ).rejects.toMatchObject({ code: 'device-action-unavailable' });
        expect(backend.actions).toHaveLength(2);
        expect(admitted).toHaveLength(1);
    });

    test('records for the seconds asked into the machine captures, and writes the clipboard through a session it holds', async () => {
        const path = await driver.record('chat-1', SIMULATOR, 45, 'phone-node');

        expect(slept).toEqual([45_000]);
        expect(path.startsWith(join(home, 'device-captures', 'phone-node-'))).toBe(true);
        expect(backend.recordings).toEqual([{ file: path, stopped: true }]);
        expect(await driver.clipboard('chat-1', SIMULATOR, 'pasted')).toBe('pasted');
        expect(backend.clipboard).toBe('pasted');
        expect(backend.source.starts).toBe(1);
        expect(admitted.map((entry) => entry.step.kind)).toEqual(['record', 'clipboard']);
    });

    test('never reads the clipboard of a simulator, which follows the Mac', async () => {
        backend.clipboard = 'copied on the Mac';
        await expect(driver.clipboard('chat-1', SIMULATOR, null)).rejects.toMatchObject({ code: 'device-action-unavailable' });
        expect(admitted).toHaveLength(0);
    });

    test('types through a session it holds, which lets go a minute later like any other call', async () => {
        await driver.type('chat-1', SIMULATOR, 'Grüße');
        expect(backend.typed).toEqual(['Grüße']);
        expect(backend.source.chords).toEqual([[0xe3, 0x19]]);
        expect(driver.abilities(SIMULATOR).type).toBe(true);
        timers.advance(AGENT_HOLD_IDLE_MS);
        await nextTurn();
        expect(backend.source.stops).toBe(1);
    });

    test('keeps its session while a long text is still being typed', async () => {
        const slow = new (class extends RecordingBackend {
            override async type(_deviceId: string, text: string, keyboard: () => Promise<DeviceKeyboard>): Promise<void> {
                const session = await keyboard();

                for (const usage of text.split('').map((digit) => Number(digit))) {
                    await session.keys([usage]);
                    timers.advance(AGENT_HOLD_IDLE_MS - 1);
                    await nextTurn();
                }
            }
        })();
        const typing = new DeviceDriver({ home, manager: new DeviceManager([slow]), gate: OPEN_GATE, timers });

        await typing.type('chat-1', SIMULATOR, '123');

        expect(slow.source.chords).toEqual([[1], [2], [3]]);
        expect(slow.source.stops).toBe(0);
        timers.advance(AGENT_HOLD_IDLE_MS);
        await nextTurn();
        expect(slow.source.stops).toBe(1);
    });

    test('pastes through the clipboard of a session it holds, the way an Android device takes text', async () => {
        const android = new (class extends RecordingBackend {
            override async type(_deviceId: string, text: string, keyboard: () => Promise<DeviceKeyboard>): Promise<void> {
                this.typed.push(text);
                await (await keyboard()).paste(text);
            }
        })(EMULATOR);
        const emulators = new DeviceDriver({ home, manager: new DeviceManager([android]), gate: OPEN_GATE, timers, sleep: async () => undefined });

        await emulators.type('chat-1', EMULATOR, 'Grüße 🎉 你好');

        expect(android.source.pasted).toEqual(['Grüße 🎉 你好']);
        timers.advance(AGENT_HOLD_IDLE_MS);
        await nextTurn();
        expect(android.source.stops).toBe(1);
    });

    test('refuses to type where the backend has no way to, or the gate says no', async () => {
        const readOnly = { ...SIMULATOR, capabilities: { ...SIMULATOR.capabilities, input: false } };
        await expect(driver.type('chat-1', readOnly, 'hi')).rejects.toMatchObject({ code: 'device-input-unavailable' });
        gate = { admit: () => ({ code: 'taken-over', message: 'The person took this device over' }) };
        await expect(driver.type('chat-1', SIMULATOR, 'hi')).rejects.toMatchObject({ code: 'taken-over' });
        expect(backend.typed).toEqual([]);
    });
});

describe('DeviceDriver on a device with a tree', () => {
    let reading: ReadingBackend;

    beforeEach(() => {
        reading = new ReadingBackend();
        backend = reading;
        driver = new DeviceDriver({
            home,
            manager: new DeviceManager([reading]),
            timers,
            sleep: async () => undefined,
            gate: notingGate()
        });
    });

    test('reads the elements as looking, and filters them to a text with what they sit in', async () => {
        expect(driver.abilities(SIMULATOR).tree).toBe(true);
        const whole = await driver.tree('chat-1', SIMULATOR);
        expect(whole).toMatchObject({ screen: { width: 1000, height: 2000 }, truncated: false, count: 7, matches: null });
        expect(whole.elements).toHaveLength(7);
        const found = await driver.tree('chat-1', SIMULATOR, 'wi-fi');
        expect(found.matches).toBe(1);
        expect(found.elements.map((element) => element.handle)).toEqual([0, 2, 4]);
        expect(admitted).toEqual([
            { caller: 'chat-1', step: { kind: 'shot' } },
            { caller: 'chat-1', step: { kind: 'shot' } }
        ]);
    });

    test('taps the middle of an element without a shot, counted in the screen the tree has', async () => {
        await driver.tree('chat-1', SIMULATOR);
        await driver.tapElement('chat-1', SIMULATOR, 4);
        expect(backend.source.inputs).toEqual([
            { kind: 'pointer', phase: 'down', x: 0.5, y: 695 / 2000 },
            { kind: 'pointer', phase: 'up', x: 0.5, y: 695 / 2000 }
        ]);
        expect(admitted.at(-1)).toEqual({ caller: 'chat-1', step: { kind: 'tap', x: 0.5, y: 695 / 2000 } });
    });

    test('refuses an element without a state, one the state does not have, and one off the screen', async () => {
        await expect(driver.tapElement('chat-1', SIMULATOR, 3)).rejects.toMatchObject({ code: 'stale-element' });
        await driver.tree('chat-1', SIMULATOR);
        await expect(driver.tapElement('chat-1', SIMULATOR, 7)).rejects.toMatchObject({ code: 'unknown-element', message: expect.stringContaining('0 to 6') });
        await expect(driver.tapElement('chat-1', SIMULATOR, 5)).rejects.toMatchObject({ code: 'offscreen-element' });
        expect(backend.source.inputs).toEqual([]);
    });

    test('points the handles into the newest state, and drops them when a read fails', async () => {
        await driver.tree('chat-1', SIMULATOR);
        reading.screen = { ...SAMPLE_TREE, root: { ...SAMPLE_TREE.root, children: [] } };
        await driver.tree('chat-1', SIMULATOR);
        await expect(driver.tapElement('chat-1', SIMULATOR, 3)).rejects.toMatchObject({ code: 'unknown-element' });
        reading.failure = new Error('The simulator did not answer');
        await expect(driver.tree('chat-1', SIMULATOR)).rejects.toMatchObject({ code: 'device-helper-failed' });
        await expect(driver.tapElement('chat-1', SIMULATOR, 0)).rejects.toMatchObject({ code: 'stale-element' });
    });

    test('keeps the reader while the agent calls, and ends it a minute after the last call or when the daemon stops', async () => {
        await driver.tree('chat-1', SIMULATOR);
        timers.advance(AGENT_HOLD_IDLE_MS - 1);
        await driver.shot('chat-1', SIMULATOR, 'phone-node');
        timers.advance(AGENT_HOLD_IDLE_MS - 1);
        expect(reading.closed).toEqual([]);
        timers.advance(1);
        expect(reading.closed).toEqual(['sim-1']);
        await expect(driver.tapElement('chat-1', SIMULATOR, 3)).rejects.toMatchObject({ code: 'stale-element' });

        await driver.tree('chat-1', SIMULATOR);
        driver.releaseAll();
        expect(reading.closed).toEqual(['sim-1', 'sim-1']);
    });

    test('reads while the person holds the device, but does not tap', async () => {
        await driver.tree('chat-1', SIMULATOR);
        gate = { admit: (_device, _caller, step) => (step.kind === 'shot' ? null : { code: 'paused', message: 'The person paused you' }) };
        expect((await driver.tree('chat-1', SIMULATOR)).count).toBe(7);
        await expect(driver.tapElement('chat-1', SIMULATOR, 3)).rejects.toMatchObject({ code: 'paused' });
    });

    test('refuses a tree on a device that has none', async () => {
        const plain = new DeviceDriver({ home, manager: new DeviceManager([new RecordingBackend()]), gate: OPEN_GATE, timers });
        expect(plain.abilities(SIMULATOR).tree).toBe(false);
        await expect(plain.tree('chat-1', SIMULATOR)).rejects.toMatchObject({ code: 'device-tree-unavailable' });
    });
});
