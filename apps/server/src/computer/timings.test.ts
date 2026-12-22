import { expect, test } from 'bun:test';
import { timeComputerTool, timeHelperCall } from './timings.ts';

test('measures simultaneous tools separately without recording field text or errors', async () => {
    const samples: unknown[] = [];
    const report = (sample: unknown) => samples.push(sample);
    const hold = Promise.withResolvers<string[]>();
    const first = timeComputerTool('computer_read', () => timeHelperCall('read', () => hold.promise), report);

    const second = timeComputerTool(
        'computer_state',
        (image) => {
            image();

            return timeHelperCall('state', async () => ['private', 'é']);
        },
        report
    );

    expect(await second).toEqual(['private', 'é']);

    hold.reject(new Error('sensitive'));

    await expect(first).rejects.toThrow('sensitive');
    expect(samples).toEqual([
        { tool: 'computer_state', ms: expect.any(Number), phases: [{ command: 'state', ms: expect.any(Number) }], images: 1, textBytes: 10 },
        { tool: 'computer_read', ms: expect.any(Number), phases: [{ command: 'read', ms: expect.any(Number) }], images: 0, textBytes: null }
    ]);
});
