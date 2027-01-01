import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { BrowserDriveAction, BrowserInfo, BrowserPageState, PageErrors } from '@ruimte/contracts';
import { tempHomes } from '../temp-home-test-helpers.ts';
import { BrowserDriver, type DriveOutcome } from './drive.ts';

const ERRORS: PageErrors = { since: 1, errors: 1, warnings: 0, entries: [{ level: 'error', text: 'TypeError: bad', count: 1, at: 2 }] };

let home: string;
let ownPage: BrowserInfo | null;
let driven: BrowserDriveAction[];
let asked: BrowserDriveAction[];
let held: BrowserPageState | null;
let answer: DriveOutcome | null;

function infoOf(browserId: string): BrowserInfo {
    return {
        browserId,
        url: 'https://example.com',
        title: 'Example',
        loading: false,
        canGoBack: true,
        canGoForward: false,
        error: null
    };
}

function stateOf(browserId: string): BrowserPageState {
    return {
        browserId,
        url: 'https://client.example',
        title: 'Client',
        loading: false,
        canGoBack: false,
        canGoForward: false,
        error: null
    };
}

function driverOf(): BrowserDriver {
    return new BrowserDriver(
        home,
        {
            drive: async (_browserId, action) => {
                driven.push(action);
                return ownPage;
            },
            capture: async () => (ownPage === null ? null : new Uint8Array([1, 2, 3])),
            text: async () => (ownPage === null ? null : 'Own page'),
            pageErrors: () => (ownPage === null ? null : ERRORS)
        },
        {
            drive: async (_browserId, action) => {
                asked.push(action);
                return answer;
            },
            state: () => held
        }
    );
}

const newHome = tempHomes('ruimte-drive-');

beforeEach(async () => {
    home = await newHome();
    ownPage = null;
    driven = [];
    asked = [];
    held = null;
    answer = null;
});

afterEach(() => {
    setSystemTime();
});

describe('BrowserDriver', () => {
    test('a page this machine runs itself is driven here, and no client is asked', async () => {
        ownPage = infoOf('page-1');
        expect(await driverOf().drive('page-1', { kind: 'back' })).toEqual({
            state: { browserId: 'page-1', url: 'https://example.com', title: 'Example', loading: false, canGoBack: true, canGoForward: false, error: null }
        });
        expect(driven).toEqual([{ kind: 'back' }]);
        expect(asked).toEqual([]);
    });

    test('how many errors a page here has goes with where it stands', async () => {
        const pageErrors = { since: 1, errors: 1, warnings: 0 };
        ownPage = { ...infoOf('page-1'), pageErrors };
        expect((await driverOf().drive('page-1', { kind: 'state' }))?.state?.pageErrors).toEqual(pageErrors);
    });

    test('a page a client holds is asked, and where it stands is the report it already sent', async () => {
        held = stateOf('page-1');
        expect((await driverOf().drive('page-1', { kind: 'state' }))?.state?.url).toBe('https://client.example');
        expect(asked).toEqual([]);

        answer = { state: stateOf('page-1') };
        await driverOf().drive('page-1', { kind: 'reload', ignoreCache: true });
        expect(asked).toEqual([{ kind: 'reload', ignoreCache: true }]);
    });

    test('a page nobody has open is a null, whichever kind of page the node would be', async () => {
        expect(await driverOf().drive('page-1', { kind: 'state' })).toBeNull();
        expect(await driverOf().drive('page-1', { kind: 'go', url: 'https://example.com' })).toBeNull();
        expect(await driverOf().shot('page-1')).toBeNull();
    });

    test('a page is read where it is open, under the address it is at now', async () => {
        ownPage = infoOf('page-1');
        expect(await driverOf().read('page-1')).toEqual({ url: 'https://example.com', text: 'Own page', pageErrors: ERRORS });
        expect(asked).toEqual([]);

        ownPage = null;
        answer = { state: stateOf('page-1'), text: '  Client page\n', pageErrors: ERRORS };
        expect(await driverOf().read('page-1')).toEqual({ url: 'https://client.example', text: 'Client page', pageErrors: ERRORS });
        expect(asked).toEqual([{ kind: 'text' }]);
    });

    test('a held page that gives no text is open and unread, and one nobody holds is a null', async () => {
        answer = { state: stateOf('page-1'), error: 'The page did not answer in time' };
        expect(await driverOf().read('page-1')).toEqual({ url: 'https://client.example', text: null, pageErrors: null });
        answer = null;
        expect(await driverOf().read('page-1')).toBeNull();
    });

    test('a shot is written under the machine folder, outside any project', async () => {
        ownPage = infoOf('page-1');
        const outcome = await driverOf().shot('page-1');
        expect(outcome?.path?.startsWith(join(home, 'screenshots'))).toBe(true);
        expect([...(await readFile(outcome!.path!))]).toEqual([1, 2, 3]);
    });

    test('yesterday’s shots are swept as a new one is written', async () => {
        const now = Date.UTC(2026, 9, 1);
        setSystemTime(now);
        const folder = join(home, 'screenshots');
        await mkdir(folder, { recursive: true });
        const old = join(folder, `page-1-${now - 48 * 60 * 60 * 1000}.png`);
        const recent = join(folder, `page-1-${now - 60_000}.png`);
        await writeFile(old, 'old');
        await writeFile(recent, 'recent');

        ownPage = infoOf('page-1');
        await driverOf().shot('page-1');
        const names = await readdir(folder);
        expect(names).not.toContain(basename(old));
        expect(names).toContain(basename(recent));
    });

    test('a client that holds the page but cannot photograph it says so instead of writing a file', async () => {
        answer = { state: stateOf('page-1'), error: 'This client could not photograph the page' };
        const outcome = await driverOf().shot('page-1');
        expect(outcome).toEqual({ path: null, state: stateOf('page-1'), error: 'This client could not photograph the page' });
        expect(await readdir(home)).toEqual([]);
    });
});
