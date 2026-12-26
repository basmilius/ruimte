import { spawn } from 'node:child_process';
import type { CommandResult } from './routines.ts';

/*
 * What starts a command through the person's shell. `cmd /s` takes off one outer pair of quotes and reads the rest as it
 * stands, while the usual quoting of an argument on Windows would escape the quotes inside the command.
 */
export function shellCall(command: string, platform: NodeJS.Platform, env: NodeJS.ProcessEnv): { file: string; args: string[]; verbatim: boolean } {
    return platform === 'win32'
        ? { file: env.ComSpec ?? 'cmd.exe', args: ['/d', '/s', '/c', `"${command}"`], verbatim: true }
        : { file: env.SHELL ?? '/bin/sh', args: ['-lc', command], verbatim: false };
}

/*
 * Runs a routine's command in the person's login shell and keeps what it printed, up to the cap; the
 * rest is cut with a line that says so. Never stopped on a clock: a stuck command keeps its routine
 * busy, so its next run is skipped and says why.
 */
export function runCommand(cwd: string, command: string, capBytes: number): Promise<CommandResult> {
    return new Promise((resolve, reject) => {
        const { file, args, verbatim } = shellCall(command, process.platform, process.env);
        const child = spawn(file, args, { cwd, env: process.env, stdio: ['ignore', 'pipe', 'pipe'], windowsVerbatimArguments: verbatim });
        const pieces: Buffer[] = [];
        let size = 0;
        let cut = false;
        const take = (chunk: Buffer): void => {
            if (size >= capBytes) {
                cut = true;
                return;
            }
            const room = capBytes - size;
            pieces.push(chunk.byteLength > room ? chunk.subarray(0, room) : chunk);
            size += Math.min(room, chunk.byteLength);
            cut ||= chunk.byteLength > room;
        };
        child.stdout.on('data', take);
        child.stderr.on('data', take);
        child.on('error', reject);
        child.on('close', (code, signal) => {
            if (cut) {
                pieces.push(Buffer.from(`\n[Output cut at ${capBytes} bytes]\n`));
            }
            resolve({ exitCode: code ?? (signal === null ? 1 : 128), output: new Uint8Array(Buffer.concat(pieces)) });
        });
    });
}
