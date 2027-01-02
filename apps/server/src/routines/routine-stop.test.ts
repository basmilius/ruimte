import { expect, test } from 'bun:test';
import { ManualClock } from '@adecore/agents/testing';
import { leadAndShellProject } from '../chat/lead-chat-test-helpers.ts';
import { bootTestDaemon, invokeTool, releasedProject, stopAll, wakeTurns, type TestDaemon } from '../testing/test-daemon.ts';

test('a stop of an agent run ends the agents it opened, and wakes nobody about them', async () => {
    const { root, home, store, projectId } = await releasedProject('ruimte-routine-stop-', leadAndShellProject());
    const running: TestDaemon[] = [];

    try {
        const daemon = await bootTestDaemon({ home, store, clock: new ManualClock() });
        running.push(daemon);
        const routine = {
            id: 'morning',
            outputKey: 'morning',
            kind: 'agent',
            title: 'Morning',
            prompt: 'slow',
            provider: 'claude',
            mode: 'full-access',
            perRun: 'continue',
            schedule: { kind: 'weekly', days: [1], time: '08:00' }
        };
        expect(await daemon.request('routine.save', { projectId, baseRev: 0, routine, shared: false })).toMatchObject({ ok: true });
        expect(await daemon.request('routine.runNow', { projectId, routineId: 'morning' })).toMatchObject({ ok: true });
        await daemon.worker.settled();
        const chatId = store.hiddenAgents.all()[0]!.node.id;
        await daemon.until(() => daemon.chats.get(chatId)?.info.activeTurnId !== null && daemon.chats.get(chatId)?.running === true);
        const [line] = await invokeTool(daemon, chatId, 'agent_start', { cli: 'claude', task: 'Part', prompt: 'slow' });
        const child = line!.split('\t')[0]!;
        await daemon.worker.settled();
        await daemon.until(() => daemon.chats.get(child)?.info.activeTurnId !== null);

        const { routines } = await daemon.bundles.routines.routines.list(projectId);
        const { runId } = routines[0]!.runs[0]!;
        expect(await daemon.request('routine.stop', { projectId, routineId: 'morning', runId })).toMatchObject({ ok: true });
        await daemon.worker.settled();

        expect([daemon.chats.get(chatId)?.running, daemon.chats.get(child)?.running]).toEqual([false, false]);
        expect(daemon.tasks.ofParent(chatId).map((task) => [task.status, task.wake])).toEqual([['cancelled', 'none']]);
        expect(wakeTurns(daemon)).toEqual([]);
    } finally {
        await stopAll(running, store, root);
    }
});
