import type { PtyAdapter, PtyProcess } from '../pty/pty.ts';
import { openShellEditor, type ShellEditorAddress } from './shell-editor.ts';
import { ShellPrompt } from './shell-prompt.ts';

/*
 * A line typed before the shell reads input sits in the tty's canonical queue, which macOS caps at
 * `MAX_CANON` (1024 bytes) and silently cuts, newline included. A longer line goes through the
 * shell's environment instead, so what is typed stays short whatever the note or first prompt holds.
 */
const MAX_TYPED_LINE = 1000;
export const START_LINE_ENV = 'RUIMTE_START_LINE';

interface ShellStart {
    shell: string;
    args: string[];
    cwd: string;
    cols: number;
    rows: number;
    env: Record<string, string>;
    // First line typed into the shell, so a node can open straight into a program.
    command?: string;
}

/* A shell with the private channel its prompt is read over, whoever started it. */
export interface RunningShell {
    pty: PtyProcess;
    prompt: ShellPrompt;
    /* Null for a shell without the integration that opens the channel. */
    editor: ShellEditorAddress | null;
}

export async function startShell(adapter: PtyAdapter, { command, ...options }: ShellStart): Promise<RunningShell> {
    const prompt = new ShellPrompt();
    const long = command !== undefined && Buffer.byteLength(command) > MAX_TYPED_LINE;
    const editor = options.env.RUIMTE_ZLE_INTEGRATION === '1' ? openShellEditor(options.env, prompt) : null;
    let pty: PtyProcess;

    try {
        pty = await adapter.spawn({ ...options, env: long ? { ...options.env, [START_LINE_ENV]: command } : options.env });
    } catch (error) {
        prompt.dispose();

        throw error;
    }

    editor?.bind(pty.pid);

    if (command) {
        // The line waits in the tty until the shell reads input, however long its profile takes.
        pty.write(long ? `eval "$${START_LINE_ENV}"\n` : `${command}\n`);
    }

    return { pty, prompt, editor: editor?.address ?? null };
}
