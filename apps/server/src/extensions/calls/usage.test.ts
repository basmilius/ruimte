import { describe, expect, test } from 'bun:test';
import { heldUsage } from '../machine-readings-test-helpers.ts';
import { machineWith } from '../project-calls-test-helpers.ts';
import type { ProjectCallContext } from './call.ts';
import { usageCalls } from './usage.ts';

const context = { projectId: 'project-1', machine: machineWith({ usage: heldUsage('project-1') }) } as ProjectCallContext;

describe('usage.summary', () => {
    test('is of the last seven days unless the call names them, across the end of a month', async () => {
        expect(await usageCalls['usage.summary'](context)).toMatchObject({ from: '2026-11-26', to: '2026-12-02' });
        expect(await usageCalls['usage.summary'](context, { to: '2026-03-03' })).toMatchObject({ from: '2026-02-25', to: '2026-03-03' });
    });

    test('refuses a start after its end, instead of answering that nothing was used', async () => {
        const backwards = async () => usageCalls['usage.summary'](context, { from: '2026-12-02', to: '2026-12-01' });

        await expect(backwards()).rejects.toMatchObject({ code: 'refused' });
    });
});
