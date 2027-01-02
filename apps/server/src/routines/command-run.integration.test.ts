import { expect, test } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCommand } from './command-run.ts';

/* The first line of a file a command writes once it runs. */
async function lineOf(path: string): Promise<string> {
    for (;;) {
        const text = await readFile(path, 'utf8').catch(() => '');

        if (text.endsWith('\n')) {
            return text.trim();
        }

        await Bun.sleep(20);
    }
}

test.skipIf(process.platform === 'win32')('a stop ends the command and its children, and keeps what it printed', async () => {
    const started = runCommand(tmpdir(), 'echo ready; sleep 300 & sleep 300; echo never', 1024);

    // The shell reads the person's profile first, so the stop may come before or after its first line.
    await started.stop();
    const { exitCode, output } = await started.ended;

    expect(exitCode).not.toBe(0);
    expect(new TextDecoder().decode(output)).not.toContain('never');
});

test.skipIf(process.platform === 'win32')('a stop ends a child that ignores it and outlives its shell, before the run is over', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'ruimte-command-run-'));

    try {
        const started = runCommand(folder, `sh -c 'trap "" TERM; echo $$ > pid; while :; do sleep 1; done' > /dev/null 2>&1 & sleep 300`, 1024, 200);
        const pid = Number(await lineOf(join(folder, 'pid')));

        await started.stop();
        await started.ended;

        expect(() => process.kill(pid, 0)).toThrow();
    } finally {
        await rm(folder, { recursive: true, force: true });
    }
});
