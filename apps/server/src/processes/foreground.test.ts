import { describe, expect, test } from 'bun:test';
import { holdsForeground, readTpgid } from './foreground.ts';

function printed(output: string | null) {
    return async (): Promise<string | null> => output;
}

describe('holdsForeground', () => {
    test('the shell holds the foreground only when the group in front is its own', async () => {
        expect(await holdsForeground(4211, printed('  4211\n'))).toBe(true);
        expect(await holdsForeground(4211, printed('  5120\n'))).toBe(false);
    });

    test('says nothing for a process without a terminal, output it cannot read or a ps that failed', async () => {
        expect(await holdsForeground(4211, printed('   -1\n'))).toBeNull();
        expect(await holdsForeground(4211, printed('0'))).toBeNull();
        expect(await holdsForeground(4211, printed(''))).toBeNull();
        expect(await holdsForeground(4211, printed(null))).toBeNull();
    });
});

describe('readTpgid', () => {
    test('says nothing on Windows, where a console has no foreground group', async () => {
        expect(await readTpgid(process.pid, 'win32')).toBeNull();
    });
});
