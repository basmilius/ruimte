import { expect, test } from 'bun:test';
import { shellCall } from './command-run.ts';

const COMMAND = 'git commit -m "nightly run"';

test('cmd.exe gets the command as it was typed, inside the one pair of quotes that /s takes off', () => {
    expect(shellCall(COMMAND, 'win32', { ComSpec: String.raw`C:\Windows\cmd.exe` })).toEqual({
        file: String.raw`C:\Windows\cmd.exe`,
        args: ['/d', '/s', '/c', '"git commit -m "nightly run""'],
        verbatim: true
    });
});

test('elsewhere the command is one argument of the login shell', () => {
    expect(shellCall(COMMAND, 'darwin', { SHELL: '/bin/zsh' })).toEqual({ file: '/bin/zsh', args: ['-lc', COMMAND], verbatim: false });
});
