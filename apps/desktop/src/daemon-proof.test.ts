import { describe, expect, test } from 'bun:test';
import {
    localProofOf,
    MACHINE_HAND_OVER_PATH,
    MACHINE_HEALTH_PATH,
    MACHINE_SHUTDOWN_PATH,
    MACHINE_PROOF_PATH,
    MachineProofRequestSchema,
    MACHINE_VOICE_KEY_PATH,
    MACHINE_WORK_PATH
} from '@ruimte/contracts';
import { announceHandOver, askDaemonWork, handVoiceKey, homeHolderElsewhere, proveDaemon, stopDaemonGently, type DaemonPort } from './daemon-proof';

const SECRET = 'the-local-secret';

interface Asked {
    method: string;
    path: string;
    authorization: string | null;
}

/* Whatever holds the port: it answers the proof as `prove` says and the rest as `answer` does, else the work to anyone who asks. */
function holder(prove: (nonce: string) => Promise<string | null>, answer?: (path: string) => Response) {
    const asked: Asked[] = [];
    const handed: string[] = [];
    const daemon: DaemonPort = {
        port: 4210,
        readSecret: async () => SECRET,
        nonce: () => 'a-fresh-nonce-for-every-ask',
        fetch: async (url, init) => {
            const path = new URL(url).pathname;
            asked.push({ method: init.method ?? 'GET', path, authorization: new Headers(init.headers).get('authorization') });
            if (path === MACHINE_PROOF_PATH) {
                const { nonce } = MachineProofRequestSchema.parse(JSON.parse(String(init.body)));
                const proof = await prove(nonce);
                return proof === null ? new Response('Not found', { status: 404 }) : Response.json({ proof });
            }
            if (answer !== undefined) {
                return answer(path);
            }
            if (path === MACHINE_WORK_PATH) {
                return Response.json({ terminals: 1, agents: 2 });
            }
            if (path === MACHINE_VOICE_KEY_PATH) {
                handed.push(JSON.parse(String(init.body)).key);
                return new Response(null, { status: 204 });
            }
            return new Response('Not found', { status: 404 });
        }
    };
    return { daemon, asked, handed };
}

describe('homeHolderElsewhere', () => {
    test('is the machine that proves on its own port that it has this home', async () => {
        const { daemon } = holder((nonce) => localProofOf(SECRET, 4300, nonce));

        expect(await homeHolderElsewhere(daemon, { pid: 812, port: 4300 })).toEqual({ pid: 812, port: 4300 });
    });

    test('is nobody when another home answers on the port a killed holder left behind', async () => {
        const { daemon } = holder((nonce) => localProofOf('another-secret', 4300, nonce));

        expect(await homeHolderElsewhere(daemon, { pid: 812, port: 4300 })).toBeNull();
    });

    test('asks nobody when the holder named no port, or the one just found free', async () => {
        const { daemon, asked } = holder((nonce) => localProofOf(SECRET, 4210, nonce));

        expect(await homeHolderElsewhere(daemon, { pid: null, port: null })).toBeNull();
        expect(await homeHolderElsewhere(daemon, { pid: 812, port: 4210 })).toBeNull();
        expect(asked).toEqual([]);
    });
});

describe('proveDaemon', () => {
    test('a daemon that holds the secret proves it', async () => {
        const { daemon } = holder((nonce) => localProofOf(SECRET, 4210, nonce));
        expect(await proveDaemon(daemon)).toBe(true);
    });

    test('something without the route, or with a proof it made up, does not', async () => {
        expect(await proveDaemon(holder(async () => null).daemon)).toBe(false);
        expect(await proveDaemon(holder(async () => 'made-up').daemon)).toBe(false);
        expect(await proveDaemon(holder((nonce) => localProofOf('another-secret', 4210, nonce)).daemon)).toBe(false);
    });

    test('a daemon of the same home on another port cannot answer for this one', async () => {
        expect(await proveDaemon(holder((nonce) => localProofOf(SECRET, 4300, nonce)).daemon)).toBe(false);
    });
});

describe('stopDaemonGently', () => {
    const provenHolder = (answer: (path: string) => Response) => holder((nonce) => localProofOf(SECRET, 4210, nonce), answer);
    const times = (asked: Asked[], method: string, path: string): number => asked.filter((entry) => entry.method === method && entry.path === path).length;

    test('asks once and waits until the port stops answering', async () => {
        let healthy = 2;
        const { daemon, asked } = provenHolder((path) => {
            if (path === MACHINE_HEALTH_PATH && healthy-- === 0) {
                throw new Error('refused');
            }
            return new Response(null, { status: path === MACHINE_SHUTDOWN_PATH ? 202 : 200 });
        });
        expect(await stopDaemonGently(daemon, async () => undefined)).toBe(true);
        expect(times(asked, 'POST', MACHINE_SHUTDOWN_PATH)).toBe(1);
        expect(times(asked, 'GET', MACHINE_HEALTH_PATH)).toBe(3);
    });

    test('leaves a daemon without the request, and one that stays up, to the hard stop', async () => {
        const unknown = provenHolder(() => new Response('Not found', { status: 404 }));
        expect(await stopDaemonGently(unknown.daemon, async () => undefined)).toBe(false);
        expect(unknown.asked.map(({ method, path }) => `${method} ${path}`)).toEqual([`POST ${MACHINE_PROOF_PATH}`, `POST ${MACHINE_SHUTDOWN_PATH}`]);
        const busy = provenHolder(() => new Response(null, { status: 202 }));
        expect(await stopDaemonGently(busy.daemon, async () => undefined, 3)).toBe(false);
    });

    test('leaves a daemon that accepted the stop and then hangs to the hard stop within a few tries', async () => {
        const { daemon, asked } = provenHolder((path) => {
            if (path === MACHINE_HEALTH_PATH) {
                throw new DOMException('timed out', 'TimeoutError');
            }
            return new Response(null, { status: 202 });
        });
        expect(await stopDaemonGently(daemon, async () => undefined)).toBe(false);
        expect(times(asked, 'GET', MACHINE_HEALTH_PATH)).toBe(5);
    });
});

test('a hand over is announced on the secret, and a daemon that does not know it is left to end its terminals', async () => {
    const asked: { path: string; authorization: string | null }[] = [];
    const daemon: DaemonPort = {
        port: 4210,
        readSecret: async () => SECRET,
        nonce: () => 'a-fresh-nonce-for-every-ask',
        fetch: async (url, init) => {
            const path = new URL(url).pathname;
            if (path === MACHINE_PROOF_PATH) {
                const { nonce } = MachineProofRequestSchema.parse(JSON.parse(String(init.body)));
                return Response.json({ proof: await localProofOf(SECRET, 4210, nonce) });
            }
            asked.push({ path, authorization: new Headers(init.headers).get('authorization') });
            return new Response('Not found', { status: 404 });
        }
    };
    await announceHandOver(daemon);
    expect(asked).toEqual([{ path: MACHINE_HAND_OVER_PATH, authorization: `Bearer ${SECRET}` }]);
});

describe('askDaemonWork', () => {
    test('something that answers health but cannot prove the secret never gets it', async () => {
        const { daemon, asked } = holder(async () => 'made-up');
        expect(await askDaemonWork(daemon)).toBeNull();
        expect(asked.map((entry) => entry.path)).toEqual([MACHINE_PROOF_PATH]);
        expect(asked.every((entry) => entry.authorization === null)).toBe(true);
    });

    test('a daemon that proved the secret is asked with it', async () => {
        const { daemon, asked } = holder((nonce) => localProofOf(SECRET, 4210, nonce));
        expect(await askDaemonWork(daemon)).toEqual({ terminals: 1, agents: 2 });
        expect(asked.at(-1)).toEqual({ method: 'GET', path: MACHINE_WORK_PATH, authorization: `Bearer ${SECRET}` });
    });
});

describe('handVoiceKey', () => {
    test('the key reaches only a daemon that proved the secret', async () => {
        const { daemon, asked, handed } = holder(async () => 'made-up');
        expect(await handVoiceKey(daemon, 'sk-test')).toBe(false);
        expect(asked.map((entry) => entry.path)).toEqual([MACHINE_PROOF_PATH]);
        expect(handed).toEqual([]);
    });

    test('a daemon that proved the secret takes the key with it', async () => {
        const { daemon, asked, handed } = holder((nonce) => localProofOf(SECRET, 4210, nonce));
        expect(await handVoiceKey(daemon, 'sk-test')).toBe(true);
        expect(asked.at(-1)).toEqual({ method: 'POST', path: MACHINE_VOICE_KEY_PATH, authorization: `Bearer ${SECRET}` });
        expect(handed).toEqual(['sk-test']);
    });
});
