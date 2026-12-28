import { describe, expect, test } from 'bun:test';
import type { ChatUiHost } from '@adecore/agents/chat';
import { ManualClock } from '@adecore/agents/testing';
import type { ChatUiQueryReading, HostChange, UsageLimitsSnapshot, UsageSummaryResult } from '@ruimte/contracts';
import { FakeHostProvider } from '../hosts/host-test-helpers.ts';
import { HostError, type HostCheckout } from '../hosts/provider.ts';
import { homeCardOf } from './home-cards.ts';
import { HomeReadings } from './home-readings.ts';
import { homeSources, type HomeSource, type HomeSourceHosts } from './home-sources.ts';

const PARSER = { projectId: 'p-parser', name: 'Parser', folder: '/work/parser' };
const SHOP = { projectId: 'p-shop', name: 'Shop', folder: '/work/shop' };

// The sources of a chat are tested beside it (`chat/ui-sources.integration.test.ts`); here only their place in the list counts.
const NO_CHAT_SOURCES = { sources: { 'git.status': {}, 'git.log': {}, 'launch.status': {} } } as unknown as ChatUiHost;

function unasked(): never {
    throw new Error('Not asked for in this test');
}

function hostsWith(answers: Partial<HomeSourceHosts>): HomeSourceHosts {
    return {
        openProjects: async () => [PARSER, SHOP],
        index: { locate: unasked, shows: unasked, titleFor: unasked },
        chats: unasked,
        terminals: unasked,
        routines: unasked,
        hosts: { checkouts: unasked, providerOf: unasked },
        shownChanges: { branches: unasked },
        worktreePaths: async () => [],
        limits: unasked,
        usage: unasked,
        nameOfCli: (kind) => kind,
        now: () => Date.UTC(2026, 4, 12, 10, 0),
        timeZone: () => 'UTC',
        ...answers
    };
}

function readingsOf(sources: Readonly<Record<string, HomeSource>>, clock = new ManualClock()): HomeReadings {
    return new HomeReadings({ sources, openProjects: async () => [PARSER, SHOP], link: unasked, clock });
}

/* Reads one query of a card of its own, as a client that draws the card does. */
async function read(readings: HomeReadings, source: string, args = '{}'): Promise<ChatUiQueryReading> {
    const ui = `$rows = @Query("${source}", ${args})\n<Tag>{@Count($rows)}</Tag>`;

    return await readings.query(homeCardOf({ id: 'card', column: 'first', title: 'Card', ui }), '$rows');
}

function checkout(locator: string, path: string): HostCheckout {
    return { provider: 'fake', locator, label: locator, path };
}

function change(locator: string, number: number, title: string, updatedAt: string): HostChange {
    return {
        ref: `fake:${locator}#${number}`,
        number,
        title,
        state: 'open',
        draft: false,
        author: 'person',
        url: `https://fake.test/${number}`,
        updatedAt
    } as HostChange;
}

/* The two projects with a repository each on the fake host. */
function onHost(provider: FakeHostProvider): HomeSourceHosts['hosts'] {
    return {
        checkouts: async (folder) => (folder === PARSER.folder ? [checkout('acme/parser', '/work/parser')] : [checkout('acme/shop', '/work/shop')]),
        providerOf: () => provider
    };
}

describe('the live sources of Home', () => {
    test('read the open changes of every repository in one search, each with its project', async () => {
        const provider = new FakeHostProvider();
        provider.changeList.push(
            change('Acme/Parser', 4, 'Speed up the lexer', '2026-05-11T08:00:00Z'),
            change('acme/shop', 9, 'Fix the cart', '2026-05-12T08:00:00Z')
        );

        const reading = await read(readingsOf(homeSources(hostsWith({ hosts: onHost(provider) }), NO_CHAT_SOURCES)), 'pulls', '{mine: true}');

        expect(reading).toMatchObject({
            state: 'fresh',
            value: [
                { projectId: SHOP.projectId, project: 'Shop', number: 9 },
                { projectId: PARSER.projectId, project: 'Parser', number: 4 }
            ]
        });
        expect(provider.calls).toHaveLength(1);
        expect(provider.calls[0]).toContain('"mine":true');
    });

    test('say how the checks of a change stand once, however many worktrees have its branch', async () => {
        const failing = { ...change('acme/parser', 4, 'Speed up the lexer', ''), checks: { failure: 1, pending: 2, success: 3 } };
        const merged = { ...change('acme/shop', 9, 'Fix the cart', ''), state: 'merged', checks: { failure: 1, pending: 0, success: 0 } };
        const hosts = hostsWith({
            hosts: onHost(new FakeHostProvider()),
            worktreePaths: async (folder) => [`${folder}-worktree`],
            shownChanges: {
                branches: async (cwds) => ({ branches: cwds.map((cwd) => ({ cwd, change: cwd.startsWith(PARSER.folder) ? failing : merged })) }) as never
            }
        });

        expect(await read(readingsOf(homeSources(hosts, NO_CHAT_SOURCES)), 'ci')).toMatchObject({
            state: 'fresh',
            value: [{ project: 'Parser', number: 4, state: 'failed', failed: 1, running: 2, passed: 3 }]
        });
    });

    test('read the plan windows as percents and the tokens of the open projects alone', async () => {
        const hosts = hostsWith({
            limits: () =>
                ({
                    providers: [
                        { kind: 'claude', plan: 'Max', windows: [{ kind: 'session', label: '5 hours', used: 0.424, resetsAt: Date.UTC(2026, 4, 12, 13, 30) }] }
                    ]
                }) as unknown as UsageLimitsSnapshot,
            usage: async () =>
                ({
                    projects: [
                        { projectId: PARSER.projectId, totals: { input: 100, output: 20, cacheRead: 0, cacheWrite: 0 }, costUsd: 0.123, sessions: 2 },
                        { projectId: 'p-closed', totals: { input: 900, output: 0, cacheRead: 0, cacheWrite: 0 }, costUsd: 5, sessions: 1 },
                        { projectId: null, totals: { input: 900, output: 0, cacheRead: 0, cacheWrite: 0 }, costUsd: 5, sessions: 1 }
                    ]
                }) as unknown as UsageSummaryResult
        });
        const readings = readingsOf(homeSources(hosts, NO_CHAT_SOURCES));

        expect((await read(readings, 'usage.limits')).value).toEqual([
            { cli: 'claude', account: null, plan: 'Max', window: '5 hours', kind: 'session', used: 42, resets: '13:30', resetsAt: '2026-05-12T13:30:00.000Z' }
        ]);
        expect((await read(readings, 'usage.tokens')).value).toEqual([
            { projectId: PARSER.projectId, project: 'Parser', tokens: 120, costUsd: 0.12, sessions: 2 }
        ]);
    });

    test('fail with the reason of the host, and ask it again only after a while', async () => {
        const provider = new FakeHostProvider();
        provider.failure = new HostError('gh-unauthenticated', 'Sign in to the host first');
        const clock = new ManualClock();
        const readings = readingsOf(homeSources(hostsWith({ hosts: onHost(provider) }), NO_CHAT_SOURCES), clock);

        expect(await read(readings, 'pulls')).toMatchObject({ state: 'failed', reason: 'Sign in to the host first' });
        await read(readings, 'pulls');
        expect(provider.calls).toHaveLength(1);

        provider.failure = null;
        await clock.advance(30_000);
        expect(await read(readings, 'pulls')).toMatchObject({ state: 'fresh', value: [] });
    });
});

test('one Home that reads everything at once has no more than six reads under way, and each still answers', async () => {
    const gates: Array<() => void> = [];
    const { ci } = homeSources(hostsWith({}), NO_CHAT_SOURCES);
    const slow: HomeSource = {
        ...ci,
        read: async () => {
            await new Promise<void>((resolve) => gates.push(resolve));

            return [];
        }
    };
    const readings = readingsOf({ ci: slow });
    const all = Array.from({ length: 8 }, (_, i) => read(readings, 'ci', `{project: "p-${i}"}`));

    // Every read that may start has started once the timers of the test ran dry.
    await new Promise((resolve) => setImmediate(resolve));
    expect(gates).toHaveLength(6);

    while (gates.length > 0) {
        gates.shift()!();
        await new Promise((resolve) => setImmediate(resolve));
    }

    expect((await Promise.all(all)).map(({ state }) => state)).toEqual(Array.from({ length: 8 }, () => 'fresh'));
});
