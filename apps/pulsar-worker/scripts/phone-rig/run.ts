/* An empty file for a process to write its output to; Bun writes over an existing one without clearing it. */
export async function emptyLog(path: string): Promise<Bun.BunFile> {
    await Bun.write(path, '');

    return Bun.file(path);
}

/* Runs a command to its end and answers what it printed; one that fails throws with what it said. */
export async function run(command: string[], input?: string): Promise<string> {
    const child = Bun.spawn(command, { stdin: input === undefined ? 'ignore' : new Blob([input]), stdout: 'pipe', stderr: 'pipe' });
    const [out, error, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);

    if (code !== 0) {
        throw new Error(`${command.slice(0, 3).join(' ')} failed: ${error.trim() || out.trim()}`);
    }

    return out;
}
