import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { rm } from 'node:fs/promises';
import { ManualClock } from '@adecore/agents/testing';
import { bootTestDaemon, releasedProject, type TestDaemon } from '../testing/test-daemon.ts';

// The waits of the outbox before each retry are all shorter than this.
const PAST_A_RETRY_MS = 60_000;
const RETRIES = 3;

let daemon: TestDaemon | undefined;
let root: string | undefined;

afterEach(async () => {
    await daemon?.stop();

    if (root !== undefined) {
        await rm(root, { recursive: true, force: true });
    }
});

describe('a routine run and a resume that is given up on', () => {
    test('fails the run, so the next one is no overlap', async () => {
        const released = await releasedProject('ruimte-routine-resume-', { name: 'repo', color: '#123456', views: [] });
        root = released.root;
        const clock = new ManualClock();
        daemon = await bootTestDaemon({ home: released.home, store: released.store, clock });
        const { routines } = daemon.bundles.routines;
        await routines.save(
            released.projectId,
            0,
            {
                id: 'morning',
                kind: 'agent',
                title: 'Morning summary',
                prompt: 'slow',
                provider: 'claude',
                mode: 'supervised',
                schedule: { kind: 'weekly', days: [1], time: '09:00' },
                perRun: 'new',
                outputKey: 'morning-summary'
            },
            false
        );
        const { runId } = await routines.runNow(released.projectId, 'morning');
        const run = async () => (await routines.get(released.projectId, 'morning')).routine.runs.find((candidate) => candidate.runId === runId);
        const chatId = (await run())!.chatId!;
        await daemon.until(() => daemon!.chats.get(chatId)?.info.activeTurnId != null);

        const resume = spyOn(daemon.chats, 'resumeRun').mockImplementation(async () => {
            throw new Error('The CLI would not start');
        });
        const failed = spyOn(routines, 'startFailed');
        await daemon.link.enqueue(released.projectId, chatId, { kind: 'resume-run', payload: { turnId: 'turn-1', attempt: 2 } });

        for (let attempt = 1; attempt <= RETRIES; attempt++) {
            await daemon.worker.settled();
            clock.advance(PAST_A_RETRY_MS);
        }

        await daemon.worker.settled();
        expect(failed).toHaveBeenCalledTimes(1);
        await failed.mock.results[0]!.value;
        expect(resume).toHaveBeenCalledTimes(RETRIES + 1);
        expect(await run()).toMatchObject({ state: 'failed', error: 'The CLI would not start' });
    });
});
