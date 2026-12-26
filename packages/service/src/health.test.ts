import { describe, expect, test } from 'bun:test';
import { probeHealth, settledHealth, waitForHealth } from './health';

function answering(body: unknown): (url: string, init: RequestInit) => Promise<Response> {
    return async () => Response.json(body);
}

function timedOut(): DOMException {
    return new DOMException('The operation timed out.', 'TimeoutError');
}

function clock() {
    let time = 0;

    return { now: () => time, sleep: async (ms: number) => void (time += ms) };
}

describe('probeHealth', () => {
    test('reads the health a daemon gives', async () => {
        expect(await probeHealth(4210, { fetch: answering({ ok: true, version: '0.4.0', build: 'x', service: true }) })).toEqual({
            version: '0.4.0',
            build: 'x',
            service: true,
            starting: false
        });
    });

    test('an older daemon says nothing of its build or of the service', async () => {
        expect(await probeHealth(4210, { fetch: answering({ ok: true, version: '0.3.0' }) })).toEqual({
            version: '0.3.0',
            build: null,
            service: null,
            starting: false
        });
    });

    test('a daemon that still wires itself is a Ruimte machine that is starting, whatever its status', async () => {
        const starting = async () => Response.json({ ok: true, version: '0.4.0', build: 'x', starting: true }, { status: 503 });

        expect(await probeHealth(4210, { fetch: starting })).toEqual({ version: '0.4.0', build: 'x', service: null, starting: true });
    });

    test('asks the port on loopback, bounded', async () => {
        let asked: { url: string; signal: AbortSignal | null | undefined } | null = null;
        await probeHealth(4321, {
            fetch: async (url, init) => {
                asked = { url, signal: init.signal };
                return Response.json({ ok: true, version: '1' });
            }
        });
        expect(asked).not.toBeNull();
        expect(asked!.url).toBe('http://127.0.0.1:4321/health');
        expect(asked!.signal).toBeInstanceOf(AbortSignal);
    });

    test('anything else, a plain 503 and a port nobody answers are no Ruimte', async () => {
        expect(await probeHealth(4210, { fetch: answering({ status: 'up' }) })).toBeNull();
        expect(await probeHealth(4210, { fetch: answering({ version: '0.1.0' }) })).toBeNull();
        expect(await probeHealth(4210, { fetch: answering({ ok: false, version: '0.1.0' }) })).toBeNull();
        expect(await probeHealth(4210, { fetch: answering({ ok: true }) })).toBeNull();
        expect(await probeHealth(4210, { fetch: answering('ok') })).toBeNull();
        expect(await probeHealth(4210, { fetch: async () => new Response('<html>', { status: 502 }) })).toBeNull();
        expect(await probeHealth(4210, { fetch: async () => new Response('The machine is starting', { status: 503 }) })).toBeNull();
        expect(
            await probeHealth(4210, {
                fetch: async () => {
                    throw new TypeError('Unable to connect');
                }
            })
        ).toBeNull();
    });
});

describe('waitForHealth', () => {
    test('resolves once the answer is one `accept` takes', async () => {
        const { now, sleep } = clock();
        const builds = ['old', 'old', 'new'];
        await waitForHealth(4210, (health) => health.build === 'new', {
            now,
            sleep,
            fetch: async () => Response.json({ ok: true, version: '1', build: builds.shift() })
        });
        expect(builds).toEqual([]);
    });

    test('keeps asking while nothing answers, then gives up', async () => {
        const { now, sleep } = clock();
        let asked = 0;
        const failed = waitForHealth(4210, () => true, {
            within: 100,
            now,
            sleep,
            fetch: async () => {
                asked += 1;
                throw new TypeError('Unable to connect');
            }
        });
        await expect(failed).rejects.toThrow('The background service did not come up: nothing answered');
        expect(asked).toBeGreaterThan(1);
    });

    test('waits longer for a daemon that says it is starting, and still gives up on one that never finishes', async () => {
        const slow = clock();
        await waitForHealth(4210, () => true, {
            ...slow,
            fetch: async () => Response.json({ ok: true, version: '1', starting: slow.now() < 45_000 })
        });
        expect(slow.now()).toBeGreaterThanOrEqual(45_000);

        const stuck = clock();
        const failed = waitForHealth(4210, () => true, { ...stuck, fetch: answering({ ok: true, version: '1', starting: true }) });
        await expect(failed).rejects.toThrow('it was still starting');
        expect(stuck.now()).toBeLessThan(61_000);
    });

    test('keeps the longer wait for a starting daemon that misses an ask, but not for one that ended', async () => {
        const stalled = clock();
        await waitForHealth(4210, () => true, {
            ...stalled,
            fetch: async () => {
                if (stalled.now() >= 30_000 && stalled.now() < 40_000) {
                    throw timedOut();
                }

                return Response.json({ ok: true, version: '1', starting: stalled.now() < 30_000 });
            }
        });
        expect(stalled.now()).toBeGreaterThanOrEqual(40_000);

        const ended = clock();
        const failed = waitForHealth(4210, () => true, {
            ...ended,
            fetch: async () => {
                if (ended.now() >= 30_000) {
                    throw new TypeError('Unable to connect');
                }

                return Response.json({ ok: true, version: '1', starting: true });
            }
        });
        await expect(failed).rejects.toThrow('nothing answered');
        expect(ended.now()).toBeLessThan(31_000);
    });

    test('says when the daemon that answers is not the one it waits for', async () => {
        const failed = waitForHealth(4210, () => false, { ...clock(), within: 100, fetch: answering({ ok: true, version: '1' }) });

        await expect(failed).rejects.toThrow('another version answered');
    });

    test('does not take a daemon that still starts, whatever `accept` says', async () => {
        const { now, sleep } = clock();
        const answers = [{ starting: true }, { starting: true }, {}];
        let asked = 0;
        await waitForHealth(4210, () => true, {
            now,
            sleep,
            fetch: async () => {
                asked += 1;

                return Response.json({ ok: true, version: '1', ...answers.shift() });
            }
        });
        expect(asked).toBe(3);
    });
});

describe('settledHealth', () => {
    test('waits while the daemon starts and answers what it says when done', async () => {
        const { now, sleep } = clock();
        const answers = [{ starting: true }, { starting: true }, { service: true }];
        const health = await settledHealth(4210, {
            now,
            sleep,
            fetch: async () => Response.json({ ok: true, version: '1', ...answers.shift() })
        });
        expect(health).toEqual({ version: '1', build: null, service: true, starting: false });
        expect(answers).toEqual([]);
    });

    test('answers null at once for a port that is no Ruimte', async () => {
        const { now, sleep } = clock();
        let asked = 0;
        const health = await settledHealth(4210, {
            now,
            sleep,
            fetch: async () => {
                asked += 1;

                return new Response('nope', { status: 503 });
            }
        });
        expect(health).toBeNull();
        expect(asked).toBe(1);
    });

    test('stops at once when the daemon that was starting crashed and answers nothing', async () => {
        const { now, sleep } = clock();
        let asked = 0;
        const health = await settledHealth(4210, {
            now,
            sleep,
            fetch: async () => {
                asked += 1;

                if (asked > 1) {
                    throw new Error('Connection refused');
                }

                return Response.json({ ok: true, version: '1', starting: true }, { status: 503 });
            }
        });
        expect(health).toBeNull();
        expect(asked).toBe(2);
    });

    test('keeps waiting for a starting daemon that misses an ask', async () => {
        const { now, sleep } = clock();
        const answers = [{ starting: true }, null, { service: true }];
        const health = await settledHealth(4210, {
            now,
            sleep,
            fetch: async () => {
                const answer = answers.shift();

                if (!answer) {
                    throw timedOut();
                }

                return Response.json({ ok: true, version: '1', ...answer });
            }
        });
        expect(health).toEqual({ version: '1', build: null, service: true, starting: false });
    });

    test('gives the last answer, still starting, when the time is up', async () => {
        const { now, sleep } = clock();
        const health = await settledHealth(4210, {
            within: 100,
            now,
            sleep,
            fetch: async () => Response.json({ ok: true, version: '1', starting: true }, { status: 503 })
        });
        expect(health?.starting).toBe(true);
    });
});
