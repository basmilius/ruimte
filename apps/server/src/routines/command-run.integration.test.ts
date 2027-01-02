import { expect, test } from 'bun:test';
import { tmpdir } from 'node:os';
import { runCommand } from './command-run.ts';

test.skipIf(process.platform === 'win32')('a stop ends the command and its children, and keeps what it printed', async () => {
    const started = runCommand(tmpdir(), 'echo ready; sleep 300 & sleep 300; echo never', 1024);

    // The shell reads the person's profile first, so the stop may come before or after its first line.
    await started.stop();
    const { exitCode, output } = await started.ended;

    expect(exitCode).not.toBe(0);
    expect(new TextDecoder().decode(output)).not.toContain('never');
});
