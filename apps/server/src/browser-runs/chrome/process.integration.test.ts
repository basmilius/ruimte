import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startChrome } from './process.ts';

let folder: string;
let path: string;
let profile: string;
let session: AbortController;

beforeEach(() => {
    folder = realpathSync(mkdtempSync(join(tmpdir(), 'chrome-process-')));
    path = join(folder, 'browser');
    profile = join(folder, 'profile');
    session = new AbortController();
});

afterEach(() => {
    rmSync(folder, { recursive: true, force: true });
});

function start(): Promise<unknown> {
    return startChrome({ path, profile, proxyPort: 1, crashed: () => undefined, signal: session.signal });
}

function alive(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    } catch {
        return false;
    }
}

// Programs in the place of Chrome, so this needs no browser on the machine.
describe.skipIf(process.platform === 'win32')('a browser that does not start', () => {
    test('fails and leaves no profile when its program cannot run', async () => {
        writeFileSync(path, 'half an update', { mode: 0o600 });

        expect(await start().catch((error) => error)).toMatchObject({ code: 'browser-failed', message: 'Chrome did not start' });
        expect(existsSync(profile)).toBe(false);
    });

    test('ends with its session, and does not wait for the browser to answer', async () => {
        const started = join(folder, 'pid');
        writeFileSync(path, `#!/bin/sh\necho $$ >${started}\nexec sleep 60\n`);
        chmodSync(path, 0o700);
        const starting = start().catch((error) => error);

        for (let i = 0; i < 200 && !(existsSync(started) && readFileSync(started, 'utf8').endsWith('\n')); i++) {
            await Bun.sleep(10);
        }

        const pid = Number(readFileSync(started, 'utf8'));
        expect(alive(pid)).toBe(true);
        session.abort();

        expect(await starting).toMatchObject({ code: 'browser-failed' });
        expect(existsSync(profile)).toBe(false);

        // It stays listed until it is reaped, which happens a moment after the signal.
        for (let i = 0; i < 200 && alive(pid); i++) {
            await Bun.sleep(10);
        }

        expect(alive(pid)).toBe(false);
    });
});
