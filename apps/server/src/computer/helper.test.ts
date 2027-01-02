import { describe, expect, test } from 'bun:test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { MAX_KEY_COMBOS, MAX_TYPED_LENGTH } from '@ruimte/actions';
import { tempHomes } from '../temp-home-test-helpers.ts';
import { FakeHelper, tempHome } from './computer-test-helpers.ts';
import { DoctorResultSchema, StateResultSchema } from './helper-protocol.ts';
import { answerWithinMs, ComputerHelper, HelperFailure, locateHelperApp } from './helper.ts';

const helperRoot = tempHomes('ruimte-helper-');

async function helperOver(fake: FakeHelper, launches: string[] = [], appPath: string | null = '/Apps/Helper.app') {
    return new ComputerHelper({
        home: await tempHome(),
        appPath,
        transport: fake,
        launch: async (path, home) => {
            launches.push(`${path} ${home}`);
            fake.running = true;
        },
        sleep: async () => undefined
    });
}

async function failureOf(work: Promise<unknown>): Promise<HelperFailure> {
    try {
        await work;
    } catch (error) {
        return error as HelperFailure;
    }
    throw new Error('no failure');
}

describe('the helper', () => {
    test('a sequence gets only the remaining budget, including the final state', () => {
        expect(answerWithinMs({ command: 'sequence-step', timeout: 1.5 })).toBe(1500);
        expect(answerWithinMs({ command: 'sequence-state', timeout: 0.1 })).toBe(100);
    });

    test('checks authority after loading the secret and again when the socket connects', async () => {
        const events: string[] = [];

        const helper = new ComputerHelper({
            home: await tempHome(),
            appPath: '/Apps/Helper.app',
            secret: async () => {
                events.push('secret');

                return 'secret';
            },
            transport: {
                async send(_request, canSend) {
                    events.push('connected');
                    canSend?.();
                    events.push('sent');

                    return {};
                },
                stream: () => Promise.reject(new Error('unused'))
            }
        });

        const refusal = new Error('revoked');

        const check = () => {
            events.push('check');

            if (events.includes('connected')) {
                throw refusal;
            }
        };

        expect(await helper.ask({ command: 'sequence-state' }, StateResultSchema, check).catch((error: unknown) => error)).toBe(refusal);
        expect(events).toEqual(['secret', 'check', 'connected', 'check']);
    });

    test('gets the time a wait waits for on top of the time any request has to answer in', () => {
        expect(answerWithinMs({ command: 'click' })).toBe(20_000);
        expect(answerWithinMs({ command: 'wait', timeout: 110 })).toBe(130_000);
        expect(answerWithinMs({ command: 'wait', text: 'Saved', timeout: 10 })).toBe(30_000);
    });

    test('gets the time its keys take for the longest type or key, past the slowest pace the helper types at', () => {
        // A Return in the background is the slowest key to type: a press of 25 ms and the 40 ms gap after it. A combo waits 60 ms after its press.
        const typed = 65;
        const combo = 85;
        expect(answerWithinMs({ command: 'type', text: '\n'.repeat(MAX_TYPED_LENGTH) })).toBeGreaterThan(20_000 + MAX_TYPED_LENGTH * typed);
        expect(answerWithinMs({ command: 'key', combos: Array.from({ length: MAX_KEY_COMBOS }, () => 'return') })).toBeGreaterThan(
            20_000 + MAX_KEY_COMBOS * combo
        );
        expect(answerWithinMs({ command: 'type', text: 'hi' })).toBeLessThan(21_000);
    });

    test('is started once when its socket is closed, and signs every request with the local secret', async () => {
        const fake = new FakeHelper();
        fake.running = false;
        const launches: string[] = [];
        const helper = await helperOver(fake, launches);
        const doctor = await helper.request({ command: 'doctor', prompt: false }, DoctorResultSchema);
        expect(doctor.ready).toBe(true);
        expect(launches).toHaveLength(1);
        expect(fake.requests.every((request) => request.secret === 'secret')).toBe(true);
    });

    test('is only asked, never started, by ask and quit', async () => {
        const fake = new FakeHelper();
        fake.running = false;
        const launches: string[] = [];
        const helper = await helperOver(fake, launches);
        expect(await helper.ask({ command: 'doctor' }, DoctorResultSchema)).toBeNull();
        await helper.quit();
        expect(launches).toEqual([]);
    });

    test('names a helper that serves another home, and a reply it cannot read', async () => {
        const fake = new FakeHelper();
        const helper = await helperOver(fake);
        fake.error = 'the request does not carry the local secret of /other';
        fake.errorCode = 'home-refused';
        expect((await failureOf(helper.request({ command: 'state', app: '1' }, StateResultSchema))).code).toBe('helper-busy');
        // A helper from before the codes, still running for another Ruimte.
        fake.error = 'refused: the request does not carry the local secret of /other';
        fake.errorCode = null;
        expect((await failureOf(helper.request({ command: 'state', app: '1' }, StateResultSchema))).code).toBe('helper-busy');
        fake.error = null;
        expect((await failureOf(helper.request({ command: 'click', app: '1' }, StateResultSchema))).code).toBe('helper-invalid');
    });

    test('says so on a machine without one', async () => {
        const helper = await helperOver(new FakeHelper(), [], null);
        expect(helper.present).toBe(false);
        expect((await failureOf(helper.request({ command: 'apps' }, DoctorResultSchema))).code).toBe('unavailable');
    });

    test('a disconnected action never launches another process', async () => {
        const fake = new FakeHelper();
        fake.running = false;
        const launches: string[] = [];
        const helper = await helperOver(fake, launches);
        const failure = await failureOf(helper.request({ command: 'click', app: '1' }, StateResultSchema));

        expect(failure.code).toBe('helper-unreachable');
        expect(launches).toEqual([]);
    });

    test('gives up on a helper that never opens its socket', async () => {
        const fake = new FakeHelper();
        fake.running = false;
        const helper = new ComputerHelper({
            home: await tempHome(),
            appPath: '/Apps/Helper.app',
            transport: fake,
            launch: async () => undefined,
            sleep: async () => undefined
        });
        expect((await failureOf(helper.request({ command: 'doctor', prompt: false }, DoctorResultSchema))).code).toBe('helper-unreachable');
    });
});

describe('a film', () => {
    const film = { command: 'film', agent: 'chat-1', film: 'f1', width: 1280 } as const;

    test('starts once the helper says so, and ends when the reader leaves without telling it', async () => {
        const fake = new FakeHelper();
        const helper = await helperOver(fake);
        const heard: string[] = [];
        const close = await helper.film(film, { message: ({ type }) => heard.push(type), ended: () => heard.push('ended') });
        fake.films[0]!.view({ state: 'none' });
        close();

        expect(heard).toEqual(['view']);
        expect(fake.films).toEqual([]);
        expect(fake.requests).toMatchObject([{ ...film, secret: 'secret' }]);
    });

    test('is refused in the words of the helper, which an older one has for every film', async () => {
        const fake = new FakeHelper();
        fake.filmRefusal = { ok: false, error: 'unknown command "film"' };
        const failure = await failureOf((await helperOver(fake)).film(film, { message: () => undefined, ended: () => undefined }));

        expect(failure.code).toBe('helper-error');
        expect(failure.message).toBe('unknown command "film"');
    });

    test('starts no helper', async () => {
        const fake = new FakeHelper();
        fake.running = false;
        const launches: string[] = [];
        const helper = await helperOver(fake, launches);

        expect((await failureOf(helper.film(film, { message: () => undefined, ended: () => undefined }))).code).toBe('helper-unreachable');
        expect(launches).toEqual([]);
    });
});

describe('quitting the helper for a fresh launch', () => {
    test('waits while it still answers, and returns once its socket is closed', async () => {
        const fake = new FakeHelper();
        fake.lingerAfterQuit = 3;
        const helper = await helperOver(fake);
        await helper.quitAndWait();
        expect(fake.running).toBe(false);
        expect(fake.requests.map((request) => request.command)).toEqual(['quit', 'doctor', 'doctor', 'doctor']);
    });

    test('gives up on a helper that keeps answering', async () => {
        const fake = new FakeHelper();
        fake.lingerAfterQuit = 1_000;
        const helper = await helperOver(fake);
        expect((await failureOf(helper.quitAndWait())).code).toBe('helper-unreachable');
    });
});

describe('where the helper is', () => {
    test('beside the packaged daemon, in a checkout, and nowhere off macOS', async () => {
        const root = await helperRoot();
        const packaged = join(root, 'Ruimte.app', 'Contents');
        await mkdir(join(packaged, 'Helpers', 'Ruimte Computer Use.app'), { recursive: true });
        const execPath = join(packaged, 'Resources', 'bin', 'ruimte');
        expect(locateHelperApp({ platform: 'darwin', compiled: true, execPath, sourceDir: '/nowhere' })).toBe(
            join(packaged, 'Helpers', 'Ruimte Computer Use.app')
        );
        expect(locateHelperApp({ platform: 'linux', compiled: true, execPath, sourceDir: '/nowhere' })).toBeNull();

        await mkdir(join(root, 'apps', 'computer-use', 'dist', 'Ruimte Computer Use Dev.app'), { recursive: true });
        const sourceDir = join(root, 'apps', 'server', 'src');
        expect(locateHelperApp({ platform: 'darwin', compiled: false, execPath: '/usr/bin/bun', sourceDir })).toBe(
            join(root, 'apps', 'computer-use', 'dist', 'Ruimte Computer Use Dev.app')
        );
    });
});
