import { describe, expect, test } from 'bun:test';
import type { ChatUiHost } from '@adecore/agents/chat';
import { ManualClock } from '@adecore/agents/testing';
import type { ChatUiQueryReading, HomeCard, HostChange, RoutineEntry, UsageLimitsSnapshot, UsageSummaryResult } from '@ruimte/contracts';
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
        index: { locate: unasked, shows: unasked, titleFor: unasked },
        projects: unasked,
        chats: unasked,
        terminals: unasked,
        routines: unasked,
        isChats: unasked,
        hosts: { checkouts: unasked, providerOf: unasked },
        shownChanges: { branches: unasked },
        worktreePaths: async () => [],
        limits: unasked,
        usage: unasked,
        feeds: { read: unasked },
        nameOfCli: (kind) => kind,
        now: () => Date.UTC(2026, 4, 12, 10, 0),
        timeZone: () => 'UTC',
        ...answers
    };
}

/* A second host whose calls all fail. */
function unanswered(): FakeHostProvider {
    const provider = new FakeHostProvider();
    provider.failure = new HostError('gh-unauthenticated', 'Sign in to the host first');

    return provider;
}

function readingsOf(sources: Readonly<Record<string, HomeSource>>, clock = new ManualClock(), openProjects = async () => [PARSER, SHOP]): HomeReadings {
    return new HomeReadings({ sources, openProjects, link: unasked, clock });
}

/* Reads one query of a card of its own, as a client that draws the card does. */
async function read(readings: HomeReadings, source: string, args = '{}'): Promise<ChatUiQueryReading> {
    const ui = `$rows = @Query("${source}", ${args})\n<Tag>{@Count($rows)}</Tag>`;

    return await readings.query('mac-1', homeCardOf({ id: 'card', column: 'first', title: 'Card', ui }), '$rows');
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

function routineIn(projectId: string, projectName: string, title: string): RoutineEntry {
    return {
        projectId,
        projectName,
        routine: { id: title, title, schedule: { kind: 'weekly', days: [1], time: '08:00' } },
        local: {},
        approved: true,
        next: null,
        runs: []
    } as unknown as RoutineEntry;
}

describe('the live sources of Home', () => {
    test('list the projects last opened first, the closed ones only when asked for, and never Chats', async () => {
        const at = Date.UTC(2026, 4, 12, 9, 0);
        const hosts = hostsWith({
            projects: async () => [
                { projectId: 'p-closed', name: 'Closed', lastOpenedAt: at - 172_800_000, closedAt: at },
                { projectId: PARSER.projectId, name: 'Parser', lastOpenedAt: at - 60_000, closedAt: null },
                { projectId: 'p-chats', name: 'Chats', lastOpenedAt: at, closedAt: null, scratch: true },
                { projectId: SHOP.projectId, name: 'Shop', lastOpenedAt: at, closedAt: null }
            ]
        });
        const readings = readingsOf(homeSources(hosts, NO_CHAT_SOURCES));

        expect((await read(readings, 'projects')).value).toMatchObject([
            { project: 'Shop', state: 'open', opened: '09:00', openedAt: '2026-05-12T09:00:00.000Z' },
            { project: 'Parser', state: 'open' }
        ]);
        expect((await read(readings, 'projects', '{state: "all"}')).value).toMatchObject([
            { project: 'Shop' },
            { project: 'Parser' },
            { project: 'Closed', state: 'closed', opened: 'May 10, 09:00' }
        ]);
    });

    test('list the projects of today by the work of their agents as well as by the day they were opened', async () => {
        const lastWeek = Date.UTC(2026, 4, 5, 9, 0);
        const hosts = hostsWith({
            projects: async () => [
                { projectId: PARSER.projectId, name: 'Parser', lastOpenedAt: lastWeek, closedAt: null },
                { projectId: 'p-idle', name: 'Idle', lastOpenedAt: lastWeek, closedAt: null },
                { projectId: SHOP.projectId, name: 'Shop', lastOpenedAt: Date.UTC(2026, 4, 12, 8, 0), closedAt: null }
            ],
            usage: async ({ from, to }) =>
                ({ projects: from === '2026-05-12' && to === from ? [{ projectId: PARSER.projectId }] : [] }) as unknown as UsageSummaryResult
        });
        const reading = await read(readingsOf(homeSources(hosts, NO_CHAT_SOURCES)), 'projects', '{days: 1}');

        expect(reading.value).toMatchObject([{ project: 'Shop' }, { project: 'Parser' }]);
    });

    test('list the routines of Chats beside those of the open projects, and only for a card that asks for all', async () => {
        const hosts = hostsWith({
            routines: async () => [
                routineIn(PARSER.projectId, 'Parser', 'Check the dependencies'),
                routineIn('p-chats', 'Chats', 'Write my Home'),
                routineIn('p-closed', 'Closed', 'Clean up')
            ],
            isChats: (projectId) => projectId === 'p-chats'
        });
        const readings = readingsOf(homeSources(hosts, NO_CHAT_SOURCES));

        expect((await read(readings, 'routines', '{project: null}')).value).toMatchObject([
            { project: 'Parser', title: 'Check the dependencies' },
            { project: 'Chats', title: 'Write my Home' }
        ]);
        expect((await read(readings, 'routines', `{project: "${PARSER.projectId}"}`)).value).toMatchObject([{ project: 'Parser' }]);
    });

    test('say of a routine what a Run takes: its next time or its schedule in words, and where it stands', async () => {
        const next = Date.UTC(2026, 4, 13, 3, 0);
        const routine = (title: string, more: object): RoutineEntry => ({ ...routineIn(PARSER.projectId, 'Parser', title), ...more }) as RoutineEntry;
        const hosts = hostsWith({
            routines: async () => [
                routine('Planned', { next }),
                routine('Waits on a person', { next, runs: [{ state: 'needs-you', at: next }] }),
                routine('Paused', { local: { pausedAt: 1 } })
            ],
            isChats: () => false
        });

        expect((await read(readingsOf(homeSources(hosts, NO_CHAT_SOURCES)), 'routines')).value).toMatchObject([
            { title: 'Planned', at: '2026-05-13T03:00:00.000Z', state: 'planned' },
            { title: 'Waits on a person', state: 'running' },
            { title: 'Paused', at: expect.stringContaining('08:00'), state: 'paused' }
        ]);
    });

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

    test('ask for a repository once and keep the changes of one host when another does not answer', async () => {
        const [provider, broken] = [new FakeHostProvider(), unanswered()];
        provider.changeList.push(change('acme/parser', 4, 'Speed up the lexer', '2026-05-11T08:00:00Z'));
        const hosts: HomeSourceHosts['hosts'] = {
            checkouts: async (folder) =>
                folder === PARSER.folder
                    ? [checkout('acme/parser', '/work/parser'), checkout('Acme/Parser', '/work/parser-copy')]
                    : [{ ...checkout('acme/shop', '/work/shop'), provider: 'other' }],
            providerOf: ({ provider: id }) => (id === 'other' ? broken : provider)
        };

        const reading = await read(readingsOf(homeSources(hostsWith({ hosts }), NO_CHAT_SOURCES)), 'pulls');

        expect(reading).toMatchObject({ state: 'fresh', value: [{ project: 'Parser', number: 4 }] });
        expect(provider.calls).toEqual([expect.stringContaining('changes acme/parser {')]);
        expect(broken.calls).toHaveLength(1);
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

    test('count the days of a period by the calendar, also over the night the clock goes back', async () => {
        const periods: string[] = [];
        const hosts = hostsWith({
            // Half past eleven at night on November 1 in New York, a day of 25 hours.
            now: () => Date.UTC(2026, 10, 2, 4, 30),
            timeZone: () => 'America/New_York',
            usage: async ({ from, to }) => {
                periods.push(`${from} ${to}`);

                return { projects: [] } as unknown as UsageSummaryResult;
            }
        });
        const readings = readingsOf(homeSources(hosts, NO_CHAT_SOURCES));

        await read(readings, 'usage.tokens', '{days: 1}');
        await read(readings, 'usage.tokens', '{days: 2}');
        await read(readings, 'usage.tokens', '{days: 3}');

        expect(periods).toEqual(['2026-11-01 2026-11-01', '2026-10-31 2026-11-01', '2026-10-30 2026-11-01']);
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
    const { 'usage.tokens': tokens } = homeSources(hostsWith({}), NO_CHAT_SOURCES);
    const slow: HomeSource = {
        ...tokens,
        read: async () => {
            await new Promise<void>((resolve) => gates.push(resolve));

            return [];
        }
    };
    const readings = readingsOf({ 'usage.tokens': slow });
    const all = Array.from({ length: 8 }, (_, i) => read(readings, 'usage.tokens', `{days: ${i + 1}}`));

    // Every read that may start has started once the timers of the test ran dry.
    await new Promise((resolve) => setImmediate(resolve));
    expect(gates).toHaveLength(6);

    while (gates.length > 0) {
        gates.shift()!();
        await new Promise((resolve) => setImmediate(resolve));
    }

    expect((await Promise.all(all)).map(({ state }) => state)).toEqual(Array.from({ length: 8 }, () => 'fresh'));
});

test('a reading that waited its turn tells only of the projects it is kept under', async () => {
    const gates: Array<() => void> = [];
    let open = [PARSER];
    const hosts = hostsWith({
        usage: async () =>
            ({
                projects: [PARSER, SHOP].map(({ projectId }) => ({
                    projectId,
                    totals: { input: 1, output: 0, cacheRead: 0, cacheWrite: 0 },
                    costUsd: 0,
                    sessions: 1
                }))
            }) as unknown as UsageSummaryResult
    });
    const sources = homeSources(hosts, NO_CHAT_SOURCES);
    const slow: HomeSource = {
        ...sources['usage.tokens'],
        read: async () => {
            await new Promise<void>((resolve) => gates.push(resolve));

            return [];
        }
    };
    const readings = readingsOf(
        { 'usage.tokens': sources['usage.tokens'], agents: { ...slow, args: sources.agents.args } },
        new ManualClock(),
        async () => open
    );
    const ahead = (['all', 'waiting', 'working', 'failed', 'idle'] as const).map((state) => read(readings, 'agents', `{state: "${state}"}`));
    ahead.push(read(readings, 'agents', `{project: "${PARSER.projectId}"}`));
    await new Promise((resolve) => setImmediate(resolve));
    expect(gates).toHaveLength(6);

    const waiting = read(readings, 'usage.tokens');
    await new Promise((resolve) => setImmediate(resolve));
    open = [PARSER, SHOP];
    gates.forEach((go) => go());
    await Promise.all(ahead);

    expect((await waiting).value).toMatchObject([{ project: 'Parser' }]);
    expect((await read(readings, 'usage.tokens')).value).toHaveLength(2);
    open = [PARSER];
    expect((await read(readings, 'usage.tokens')).value).toMatchObject([{ project: 'Parser' }]);
});

test('a person picks from the rows of their own device, whatever another one read of the same card meanwhile', async () => {
    const { ci, 'usage.tokens': tokens } = homeSources(hostsWith({}), NO_CHAT_SOURCES);
    const row = { project: 'Parser', tokens: 1, costUsd: 0, sessions: 1 };
    const readings = readingsOf({
        'usage.tokens': { ...tokens, read: async ({ days }) => [{ ...row, projectId: days === 1 ? PARSER.projectId : SHOP.projectId }] },
        ci: { ...ci, read: async () => [] }
    });
    const card = homeCardOf({
        id: 'card',
        column: 'first',
        title: 'Card',
        ui: [
            '$days = 1',
            '$project = "none"',
            '$rows = @Query("usage.tokens", {days: $days})',
            '$ci = @Query("ci", {project: $project})',
            '<Slider value={$days} min={1} max={7} step={1}>Days</Slider>',
            '<Select value={$project}>Project<Option value="none">None</Option><Each items={$rows} as="row"><Option value={row.projectId}>{row.project}</Option></Each></Select>',
            '<Choices><Choice>Start</Choice></Choices>'
        ].join('\n')
    });
    const drawn = await readings.query('mac-1', card, '$rows', { $days: 1 });
    await readings.query('phone-1', card, '$rows', { $days: 2 });

    expect(await readings.query('mac-1', card, '$ci', { $days: 1, $project: PARSER.projectId })).toMatchObject({ state: 'fresh' });
    // Another window of the device read the card since, and this one says itself what it drew.
    const picked = { $days: 1, $project: PARSER.projectId };
    await readings.query('mac-1', card, '$rows', { $days: 2 });
    expect(await readings.choice('mac-1', card, choiceOf(card), true, picked, { $rows: drawn.readId! })).toMatchObject({ label: 'Start' });
});

function choiceOf(card: HomeCard): string {
    return card.block.nodes.flatMap((node) => node.children).find((node) => node.type === 'Choice')!.id;
}
