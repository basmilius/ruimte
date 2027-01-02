import { expect, test } from 'bun:test';
import { shellCall, treeUnder } from './command-run.ts';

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

test('a stop reaches what the command started, and nothing beside it', () => {
    const table = ['    1     0', '  400     1', '  500   400', '  501   500', '  502   501', '  503   500', '  600   400', ''].join('\n');
    expect(treeUnder(table, 500)).toEqual([500, 501, 503, 502]);
    expect(treeUnder(table, 700)).toEqual([700]);
});
