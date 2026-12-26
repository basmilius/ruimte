import { expect, test } from 'bun:test';
import { ShellPrompt, type ShellEditorState } from './shell-prompt.ts';

function fixture() {
    const prompt = new ShellPrompt();
    let state: ShellEditorState | null = { cwd: '/work tree', empty: true };
    const commands: string[] = [];
    const disconnect = prompt.connect({
        async inspect() {
            return state;
        },
        async prepare(cwd, command) {
            if (!state?.empty || state.cwd !== cwd) {
                return 'refused';
            }
            commands.push(command);
            state.empty = false;
            return 'inserted';
        },
        close() {}
    });
    return {
        prompt,
        commands,
        disconnect,
        setState(value: ShellEditorState | null) {
            state = value;
        }
    };
}

test('working directory is a live observation with explicit unknown state', async () => {
    const { prompt, setState, disconnect } = fixture();
    expect(prompt.snapshot()).toBeNull();
    expect(await prompt.inspect()).toMatchObject({ cwd: '/work tree' });
    setState({ cwd: '/changed', empty: false });
    expect(await prompt.inspect()).toMatchObject({ cwd: '/changed' });
    expect(prompt.snapshot()).toBeNull();
    disconnect();
    expect(await prompt.inspect()).toBeNull();
    expect(await new ShellPrompt().inspect()).toBeNull();
});

test('input invalidates the preview before any async work', async () => {
    const { prompt, commands } = fixture();
    await prompt.inspect();
    const preview = prompt.snapshot()!;
    prompt.input();
    expect(prompt.snapshot()).toBeNull();
    expect(await prompt.prepare(preview, 'echo hi', () => {})).toBe('refused');
    expect(commands).toEqual([]);
});

test('a new editor closes the one before it and invalidates its preview', async () => {
    const prompt = new ShellPrompt();
    const closed: string[] = [];
    const editor = (cwd: string) => ({
        inspect: async () => ({ cwd, empty: true }),
        prepare: async () => 'inserted' as const,
        close: () => void closed.push(cwd)
    });
    const disconnectFirst = prompt.connect(editor('/first'));
    await prompt.inspect();
    const preview = prompt.snapshot()!;

    prompt.connect(editor('/second'));

    expect(closed).toEqual(['/first']);
    expect(prompt.snapshot()).toBeNull();
    expect(await prompt.prepare(preview, 'echo hi', () => {})).toBe('refused');

    // The first one goes after its successor came, which must not take the channel down.
    disconnectFirst();

    expect(await prompt.inspect()).toMatchObject({ cwd: '/second' });
});

test('input while a live inspection is pending discards its answer', async () => {
    const prompt = new ShellPrompt();
    const reply = Promise.withResolvers<ShellEditorState | null>();
    prompt.connect({ inspect: () => reply.promise, prepare: async () => 'refused', close() {} });
    const pending = prompt.inspect();
    prompt.input();
    reply.resolve({ cwd: '/old', empty: true });
    expect(await pending).toBeNull();
    expect(prompt.snapshot()).toBeNull();
});

test('waiting for the editor channel resolves when it connects, and at once while it is up', async () => {
    const prompt = new ShellPrompt();
    let connected = false;
    const waiting = prompt.whenConnected().then(() => {
        connected = true;
    });
    await Promise.resolve();
    expect(connected).toBe(false);
    prompt.connect({ inspect: async () => ({ cwd: '/work', empty: true }), prepare: async () => 'inserted', close() {} });
    await waiting;
    expect(connected).toBe(true);
    await prompt.whenConnected();
});

test('a late connection cannot revive an exited session', async () => {
    const { prompt, commands } = fixture();
    await prompt.inspect();
    const preview = prompt.snapshot()!;
    prompt.dispose();
    let closed = false;
    prompt.connect({
        inspect: async () => ({ cwd: '/work tree', empty: true }),
        prepare: async () => 'inserted',
        close() {
            closed = true;
        }
    });
    expect(closed).toBe(true);
    expect(await prompt.inspect()).toBeNull();
    expect(await prompt.prepare(preview, 'echo hi', () => {})).toBe('refused');
    expect(commands).toEqual([]);
});

test('an unknown editor answer clears an earlier preview observation', async () => {
    const { prompt, setState } = fixture();
    await prompt.inspect();
    expect(prompt.snapshot()).not.toBeNull();
    setState(null);
    expect(await prompt.inspect()).toBeNull();
    expect(prompt.snapshot()).toBeNull();
});

test('input revokes preparation while its editor operation is pending', async () => {
    const prompt = new ShellPrompt();
    const reply = Promise.withResolvers<'refused'>();
    let signal: AbortSignal | undefined;
    prompt.connect({
        inspect: async () => ({ cwd: '/work', empty: true }),
        prepare: async (_cwd, _command, current) => {
            signal = current;
            return reply.promise;
        },
        close() {}
    });
    await prompt.inspect();
    const operation = prompt.prepare(prompt.snapshot()!, 'echo hi', () => {});
    expect(signal?.aborted).toBe(false);
    prompt.input();
    expect(signal?.aborted).toBe(true);
    reply.resolve('refused');
    expect(await operation).toBe('refused');
    await prompt.inspect();
    expect(prompt.snapshot()).not.toBeNull();
});
