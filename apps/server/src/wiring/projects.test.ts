import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from 'bun:test';
import { rm } from 'node:fs/promises';
import { ManualClock } from '@adecore/agents/testing';
import { bootTestDaemon, releasedProject, type TestDaemon } from '../testing/test-daemon.ts';

let root: string;
let daemon: TestDaemon;
let logged: Mock<typeof console.error>;

beforeEach(async () => {
    const project = await releasedProject('ruimte-end-session-', { name: 'repo', color: '#123456', views: [] });
    root = project.root;
    daemon = await bootTestDaemon({ home: project.home, store: project.store, clock: new ManualClock() });
    logged = spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {
    logged.mockRestore();
    await daemon.stop();
    await rm(root, { recursive: true, force: true });
});

describe('ending the session behind a node', () => {
    test('says nothing for a node that never had one', async () => {
        await daemon.host.endSession('terminal', 'never-shown');
        await daemon.host.endSession('chat', 'never-shown');

        expect(logged).not.toHaveBeenCalled();
    });

    test('logs any other failure and never rejects', async () => {
        const kill = spyOn(daemon.chats, 'kill').mockRejectedValue(new Error('The record could not be deleted'));

        await daemon.host.endSession('chat', 'chat-1');

        expect(kill).toHaveBeenCalledTimes(1);
        expect(logged).toHaveBeenCalledWith('Ending the session of chat-1 failed:', expect.stringContaining('The record could not be deleted'));
    });
});
