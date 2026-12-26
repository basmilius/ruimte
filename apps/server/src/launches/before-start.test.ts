import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { LaunchStatus, Worktree } from '@ruimte/contracts';
import { makeChatFixture, retire } from '../chat/chat-manager.fixture.test.ts';
import type { ChatManager } from '../chat/chat-manager.ts';
import type { ChatRecorder } from '../chat/chat-test-helpers.ts';
import type { OutboxWork, RunBeforeStartEntry } from '../outbox/outbox.ts';
import { BeforeStartLaunches, BeforeStartStore, SETUP_LIMIT_MS, type BeforeStartDeps } from './before-start.ts';
import type { WorktreeRun } from './runner.ts';
import { LaunchError, type ResolvedLaunch } from './store.ts';

const WORKTREE = resolve('/worktrees/repo-fix');
const OTHER = resolve('/worktrees/repo-docs');
const CHOSEN_AT = 1_500;
const MADE_AT = 2_000;

interface Run {
    worktree: string;
    cwd: string;
    end(status?: Partial<LaunchStatus>): void;
}

let fixture: Awaited<ReturnType<typeof makeChatFixture>>;
let manager: ChatManager;
let recorder: ChatRecorder;
let store: BeforeStartStore;
let setup: BeforeStartLaunches;
let entries: RunBeforeStartEntry[];
let working: Array<Promise<unknown>>;
let runs: Run[];
let running: { ended: Promise<LaunchStatus>; end(status?: Partial<LaunchStatus>): void } | null;
let stops: number;
let limits: Array<() => void>;
let worktrees: Array<Pick<Worktree, 'path' | 'projectId' | 'madeAt'>>;
let approved: boolean;
let output: string | null;
let placed: string | null;
let peerChats: Set<string>;
let firstPrompt: string | null;
let brief: string | undefined;
let launchGone: boolean;
let startRefusal: Error | null;
let workOn: boolean;
let waiters: Array<() => void>;

function take(): { ended: Promise<LaunchStatus>; end(status?: Partial<LaunchStatus>): void } {
    const { promise, resolve: settle } = Promise.withResolvers<LaunchStatus>();
    const taken = {
        ended: promise,
        end: (status: Partial<LaunchStatus> = {}) => {
            running = null;
            settle({ stopped: false, exitCode: 0, ...status } as LaunchStatus);
        }
    };
    running = taken;

    return taken;
}

function deps(): BeforeStartDeps {
    return {
        store,
        chats: {
            get: (chatId) => manager.core.get(chatId),
            loaded: (chatId) => manager.core.loaded(chatId),
            hasStored: (chatId) => manager.core.hasStored(chatId),
            create: (payload) => manager.core.create(payload),
            addNote: (chatId, level, text) => manager.core.addNote(chatId, level, text),
            deliverNote: (chatId, delivery) => manager.core.deliverNote(chatId, delivery)
        },
        launches: {
            inWorktree: async (projectId: string, launchId: string, folder: string) => {
                if (launchGone) {
                    throw new LaunchError('launch-not-found', 'This project has no launch');
                }

                return {
                    projectId,
                    folder: '/repo',
                    launch: { id: launchId, name: 'Install', kind: 'task' },
                    cwd: folder,
                    approved
                } as unknown as ResolvedLaunch;
            }
        },
        runner: {
            startIn: async (resolved, worktree): Promise<WorktreeRun> => {
                if (startRefusal !== null) {
                    throw startRefusal;
                }

                if (running !== null) {
                    return { outcome: 'running' };
                }

                const taken = take();
                runs.push({ worktree, cwd: resolved.cwd, end: taken.end });
                moved();

                return { outcome: 'started', ended: taken.ended };
            },
            ended: () => running?.ended ?? null,
            stop: async () => {
                stops += 1;
                running?.end({ stopped: true, exitCode: 130 });

                return 1;
            }
        },
        clock: {
            set: (run) => {
                limits.push(run);
                moved();

                return () => undefined;
            }
        },
        outputOf: async () => output,
        projectOf: () => placed,
        isPeerChat: (chatId) => peerChats.has(chatId),
        folderOf: (projectId) => (projectId === 'p1' ? '/repo' : null),
        worktreesOf: async () => worktrees,
        pathInRepo: async () => '',
        sendFirstPrompt: (chatId) => manager.sendFirstPrompt(chatId),
        owes: (chatId) => entries.some((entry) => entry.target === chatId),
        enqueue: async (projectId: string, target: string, work: OutboxWork) => {
            const entry = { ...work, id: `entry-${entries.length}`, projectId, target } as unknown as RunBeforeStartEntry;
            entries.push(entry);

            if (workOn) {
                working.push(workOff(entry));
            }
        }
    };
}

/* The worker's part: the entry stands until its handler is done with it. */
async function workOff(entry: RunBeforeStartEntry): Promise<void> {
    if ((await setup.handle(entry)) !== 'wait') {
        entries = entries.filter((candidate) => candidate !== entry);
    }
}

function facts() {
    return {
        holdForWorktree: (session: Parameters<BeforeStartLaunches['opening']>[0]) => setup.opening(session),
        firstPrompt: async () => {
            const prompt = firstPrompt;
            firstPrompt = null;

            return prompt === null ? null : { prompt, brief };
        }
    };
}

async function open(chatId = 'chat-1', cwd = join(WORKTREE, 'src')): Promise<void> {
    await manager.core.create({ chatId, cwd });
    manager.core.attach(chatId, 'c1');
}

function queued(chatId = 'chat-1'): string[] {
    return (manager.core.get(chatId)?.info.queue ?? []).map((message) => message.text);
}

function notes(): string[] {
    return recorder.ofKind('note').map((note) => note.text);
}

/* Everything that waits on nothing but promises has run after this. */
async function flush(): Promise<void> {
    for (let i = 0; i < 50; i += 1) {
        await Promise.resolve();
    }
}

/* Checked again whenever the preparation starts a limit or a run, so a test waits exactly as long as that takes. */
async function until(check: () => boolean): Promise<void> {
    while (!check()) {
        await new Promise<void>((moved) => waiters.push(moved));
    }
}

function moved(): void {
    waiters.splice(0).forEach((wake) => wake());
}

const untilRuns = (count: number): Promise<void> => until(() => runs.length >= count);

async function choose(launchId: string | null = 'install'): Promise<void> {
    await store.choose('p1', launchId);
}

beforeEach(async () => {
    fixture = await makeChatFixture();
    recorder = fixture.recorder;
    store = new BeforeStartStore({ path: join(fixture.home, 'launch-before-start.json'), now: () => CHOSEN_AT });
    entries = [];
    working = [];
    runs = [];
    running = null;
    stops = 0;
    limits = [];
    worktrees = [
        { path: WORKTREE, projectId: 'p1', madeAt: MADE_AT },
        { path: OTHER, projectId: 'p1', madeAt: MADE_AT }
    ];
    approved = true;
    output = null;
    placed = 'p1';
    peerChats = new Set();
    firstPrompt = null;
    brief = undefined;
    launchGone = false;
    startRefusal = null;
    workOn = true;
    waiters = [];
    setup = new BeforeStartLaunches(deps());
    manager = await fixture.remake(fixture.manager, facts());
});

afterEach(async () => {
    await retire(manager);
    await rm(fixture.home, { recursive: true, force: true });
});

describe('a chat that opens in a new worktree', () => {
    test('waits with its first prompt until the task ended, and hears that it ran', async () => {
        await choose();
        firstPrompt = 'say hello';
        await open();
        await untilRuns(1);

        expect(runs[0]).toMatchObject({ worktree: WORKTREE, cwd: WORKTREE });
        expect(recorder.ofKind('turn')).toEqual([]);
        expect(notes()).toEqual(['Install runs in this worktree first, and this chat starts once it ends. Stop Install in the launch menu to start sooner.']);

        runs[0]!.end();
        await recorder.untilIdle();

        expect(queued()).toEqual([]);
        expect(recorder.ofKind('user').map((item) => item.text)).toEqual(['say hello']);
        expect(notes()).toContain('Install ended with exit code 0.');
        expect(notes()).toContain('Install ended with exit code 0. It ran in your worktree before you started.');
    });

    test('starts and hears why when the worktrees cannot be read by the time its turn comes', async () => {
        await choose();
        workOn = false;
        await open();

        const [entry] = entries;

        setup = new BeforeStartLaunches({
            ...deps(),
            worktreesOf: async () => {
                throw new Error('git was killed');
            }
        });
        await workOff(entry!);

        expect(entries).toEqual([]);
        expect(runs).toEqual([]);
        expect(manager.core.get('chat-1')?.isRelocating).toBe(false);
        expect(notes()).toContain('The launch chosen to prepare this worktree did not start: git was killed');
    });

    test('a message a person sends meanwhile waits too', async () => {
        await choose();
        await open();
        await untilRuns(1);

        expect(await manager.core.send('chat-1', 'say hello')).toMatchObject({ queued: true });
        expect(recorder.ofKind('turn')).toEqual([]);

        runs[0]!.end();
        await recorder.untilIdle();

        expect(recorder.ofKind('user').map((item) => item.text)).toEqual(['say hello']);
    });

    test('its first prompt goes ahead of what was sent while it waited', async () => {
        await choose();
        firstPrompt = 'do the task';
        await open();
        await untilRuns(1);
        await manager.core.send('chat-1', 'and be quick');

        runs[0]!.end();
        await recorder.untilIdle();

        expect(recorder.ofKind('user')[0]?.text).toBe('do the task');
    });

    test('runs once per worktree, across a restart too, and again for a new one at the same path', async () => {
        await choose();
        await open();
        await untilRuns(1);
        runs[0]!.end();
        await Promise.all(working);

        store = new BeforeStartStore({ path: join(fixture.home, 'launch-before-start.json'), now: () => CHOSEN_AT });
        setup = new BeforeStartLaunches(deps());
        await open('chat-2');

        expect(entries).toEqual([]);
        expect(manager.core.get('chat-2')?.isRelocating).toBe(false);

        worktrees = [{ path: WORKTREE, projectId: 'p1', madeAt: MADE_AT + 1 }];
        await open('chat-3');
        await untilRuns(2);
        runs[1]!.end();
        await Promise.all(working);
    });

    test('a worktree made and prepared while the task runs elsewhere stays prepared', async () => {
        worktrees = [{ path: WORKTREE, projectId: 'p1', madeAt: MADE_AT }];
        await choose();
        await open();
        await untilRuns(1);
        store.markPrepared('p1', OTHER, MADE_AT);
        runs[0]!.end();
        await Promise.all(working);

        expect(store.isPrepared(WORKTREE, MADE_AT)).toBe(true);
        expect(store.isPrepared(OTHER, MADE_AT)).toBe(true);
    });

    test('two chats in one worktree wait for the same run', async () => {
        await choose();
        await open('chat-1');
        await open('chat-2');
        await untilRuns(1);
        await flush();

        expect(manager.core.get('chat-2')?.isRelocating).toBe(true);

        runs[0]!.end();
        await Promise.all(working);

        expect(runs).toHaveLength(1);
        expect(manager.core.get('chat-1')?.isRelocating).toBe(false);
        expect(manager.core.get('chat-2')?.isRelocating).toBe(false);
    });

    test('two new worktrees are prepared in turn, since a launch runs once at a time', async () => {
        await choose();
        await open('chat-1');
        await open('chat-2', OTHER);
        await untilRuns(1);
        await flush();

        expect(runs.map((run) => run.worktree)).toEqual([WORKTREE]);

        runs[0]!.end();
        await Promise.all([working[0], untilRuns(2)]);

        expect(manager.core.get('chat-1')?.isRelocating).toBe(false);
        expect(manager.core.get('chat-2')?.isRelocating).toBe(true);

        runs[1]!.end();
        await Promise.all(working);

        expect(runs.map((run) => run.worktree)).toEqual([WORKTREE, OTHER]);
    });

    test('a worktree whose run ended while a second chat looked at it does not run it twice', async () => {
        await choose();
        await open('chat-1');
        await untilRuns(1);

        const { promise: noted, resolve: note } = Promise.withResolvers<void>();
        const slow = deps();
        const addNote = slow.chats.addNote.bind(slow.chats);
        slow.chats = {
            ...slow.chats,
            addNote: async (...args) => {
                await noted;
                await addNote(...args);
            }
        };
        (setup as unknown as { deps: BeforeStartDeps }).deps = slow;
        await open('chat-2');
        await flush();
        runs[0]!.end();
        await working[0];
        note();
        await Promise.all(working);

        expect(runs).toHaveLength(1);
    });

    test('another choice lets a worktree in line go at once, and leaves the run that is under way', async () => {
        await choose();
        await open('chat-1');
        await open('chat-2', OTHER);
        await untilRuns(1);
        await flush();
        await choose(null);
        setup.choiceChanged('p1');
        await working[1];

        expect(manager.core.get('chat-1')?.isRelocating).toBe(true);
        expect(manager.core.get('chat-2')?.isRelocating).toBe(false);

        runs[0]!.end();
        await Promise.all(working);

        expect(runs).toHaveLength(1);
    });

    test('a command that changed while a worktree was in line does not run there', async () => {
        await choose();
        await open('chat-1');
        await open('chat-2', OTHER);
        await untilRuns(1);
        await flush();
        approved = false;
        runs[0]!.end();
        await Promise.all(working);

        expect(runs).toHaveLength(1);
        expect(notes()).toContainEqual(expect.stringContaining('waits until a person approves its command'));
    });

    test('a chat the project does not place yet is known by the project its worktree was made for', async () => {
        await choose();
        placed = null;
        await open();
        await untilRuns(1);
        runs[0]!.end();
        await Promise.all(working);

        worktrees = [{ path: OTHER, projectId: 'p2', madeAt: MADE_AT }];
        await open('chat-2', OTHER);

        expect(runs).toHaveLength(1);
    });
});

describe('a chat that starts at once', () => {
    const cases: Array<[name: string, arrange: () => void | Promise<void>, cwd?: string]> = [
        ['while the project chose no task', () => undefined],
        ['outside a worktree', () => choose(), resolve('/repo/src')],
        [
            'in a worktree from before the choice',
            async () => {
                await choose();
                worktrees = [{ path: WORKTREE, projectId: 'p1', madeAt: CHOSEN_AT - 1 }];
            }
        ],
        [
            'in a worktree nobody made through Ruimte',
            async () => {
                await choose();
                worktrees = [{ path: WORKTREE }];
            }
        ],
        [
            'when another machine gave it its task',
            async () => {
                await choose();
                peerChats.add('chat-1');
            }
        ]
    ];

    for (const [name, arrange, cwd] of cases) {
        test(name, async () => {
            await arrange();
            await open('chat-1', cwd ?? WORKTREE);

            expect(entries).toEqual([]);
            expect(working).toEqual([]);
            expect(manager.core.get('chat-1')?.isRelocating).toBe(false);
        });
    }

    test('when the command waits for approval, which it hears and which never runs', async () => {
        await choose();
        approved = false;
        firstPrompt = 'say hello';
        await open();
        await recorder.untilIdle();

        expect(runs).toEqual([]);
        expect(recorder.ofKind('user').map((item) => item.text)).toEqual(['say hello']);
        expect(notes()[0]).toContain('waits until a person approves its command');
    });

    test('when the chosen launch is gone, which it hears once', async () => {
        await choose();
        launchGone = true;
        await open('chat-1');
        await Promise.all(working);

        expect(notes()).toContainEqual(expect.stringContaining('is gone, so none runs from now on'));
        expect(store.choiceOf('p1')).toBeNull();
    });

    test('when the choice went before the task could start', async () => {
        await choose();
        workOn = false;
        await open();
        await choose(null);
        await workOff(entries[0]!);

        expect(runs).toEqual([]);
        expect(notes()).toEqual([]);
        expect(manager.core.get('chat-1')?.isRelocating).toBe(false);
    });
});

describe('a task that does not end well still starts the chat', () => {
    beforeEach(async () => {
        await choose();
        firstPrompt = 'say hello';
    });

    test('a failure is said to the person and the agent with the end of the output', async () => {
        output = `${Array.from({ length: 40 }, (_line, index) => `line ${index + 1}`).join('\n')}\nerror: lockfile had changes\n\n`;
        await open();
        await untilRuns(1);
        runs[0]!.end({ exitCode: 1 });
        await recorder.untilIdle();

        const [shown, heard] = notes().slice(1);

        expect(shown).toStartWith('Install ended with exit code 1.\n\nline 12\n');
        expect(shown).toEndWith('error: lockfile had changes');
        expect(heard).toContain('what it sets up may be missing here. The end of its output:');
        expect(heard).toEndWith('error: lockfile had changes');
        expect(recorder.ofKind('user').map((item) => item.text)).toEqual(['say hello']);
    });

    test('one that takes too long runs on beside the chat, and what is in line does not wait for it', async () => {
        output = 'resolving packages';
        await open();
        await untilRuns(1);
        await open('chat-2', OTHER);
        await flush();
        limits[0]!();
        await Promise.all(working);
        await recorder.untilIdle();

        expect(stops).toBe(0);
        expect(SETUP_LIMIT_MS).toBe(600_000);
        expect(limits).toHaveLength(1);
        expect(recorder.ofKind('user').map((item) => item.text)).toEqual(['say hello']);
        expect(notes()).toContain(
            'Install still runs in this worktree after 10 minutes, so this chat starts now. What it sets up may be missing here until it ends. The end of its output so far:\n\nresolving packages'
        );
        expect(notes()).toContain('Install did not run in this worktree, because it was still running somewhere else.');

        // Once it ended, a new worktree is prepared again.
        runs[0]!.end();
        await flush();
        worktrees = [{ path: OTHER, projectId: 'p1', madeAt: MADE_AT + 1 }];
        await open('chat-3', OTHER);
        await untilRuns(2);
        runs[1]!.end();
        await Promise.all(working);
    });

    test('one a person stops ends the wait', async () => {
        await open();
        await untilRuns(1);
        runs[0]!.end({ stopped: true, exitCode: 130 });
        await recorder.untilIdle();

        expect(notes()).toContain('Install was stopped.');
    });

    test('one that cannot start says why', async () => {
        startRefusal = new LaunchError('launch-closed', 'The project is closing');
        await open();
        await recorder.untilIdle();

        expect(notes()).toContain('Install did not start in this worktree: The project is closing');
    });

    test('a run of the task elsewhere is waited out, and not longer than the limit', async () => {
        const elsewhere = take();
        await open();

        await until(() => limits.length === 1);

        expect(runs).toEqual([]);

        elsewhere.end();
        await untilRuns(1);
        runs[0]!.end();
        await recorder.untilIdle();
        take();
        firstPrompt = null;
        await open('chat-2', OTHER);
        await until(() => limits.length === 2);
        limits[1]!();
        await Promise.all(working);

        expect(stops).toBe(0);
        expect(notes()).toContain('Install did not run in this worktree, because it was still running somewhere else after 10 minutes.');
    });
});

describe('a chat that goes while it waits', () => {
    beforeEach(async () => {
        await choose();
        firstPrompt = 'say hello';
    });

    test('takes the run along and sends nothing, and the next chat prepares the worktree again', async () => {
        await open();
        await untilRuns(1);
        await setup.ended('chat-1');

        // Paused in the queue, where whoever ends the chat finds it.
        expect(queued()).toEqual(['say hello']);

        await manager.core.stop('chat-1', 'the project was closed');
        await Promise.all(working);
        await flush();

        expect(stops).toBe(1);
        expect(recorder.ofKind('turn')).toEqual([]);

        firstPrompt = null;
        await open('chat-2');
        await untilRuns(2);
        runs[1]!.end();
        await Promise.all(working);
    });

    test('leaves the run to another chat that waits for it', async () => {
        await open();
        firstPrompt = null;
        await open('chat-2');
        await untilRuns(1);
        await flush();
        await setup.ended('chat-1');
        await flush();

        expect(stops).toBe(0);
        expect(manager.core.get('chat-2')?.isRelocating).toBe(true);

        runs[0]!.end();
        await Promise.all(working);
    });

    test('is let go once its entry is dropped, as when the agent that opened it is stopped', async () => {
        manager.core.observe((event) => setup.chatEvent(event));
        await open();
        await untilRuns(1);
        entries = [];
        await manager.core.stop('chat-1', 'the agent that opened this chat was stopped');
        await Promise.all(working);

        expect(stops).toBe(1);
        expect(recorder.ofKind('turn')).toEqual([]);
        expect(manager.core.get('chat-1')?.isRelocating).toBe(false);
    });
});

test('a restart runs the task again and then sends the prompt that waited with its brief', async () => {
    await choose();
    firstPrompt = 'say hello';
    brief = 'End this turn with the result';
    await open();
    await untilRuns(1);
    setup.close();
    runs[0]!.end({ exitCode: null });
    await Promise.all(working);

    expect(entries).toHaveLength(1);
    expect(recorder.ofKind('turn')).toEqual([]);

    setup = new BeforeStartLaunches(deps());
    manager = await fixture.remake(manager, facts());
    const done = workOff(entries[0]!);
    await untilRuns(2);

    expect(manager.core.get('chat-1')?.thread.list()).toHaveLength(1);

    manager.core.attach('chat-1', 'c1');
    runs[1]!.end();
    await done;
    await recorder.untilIdle();

    expect(entries).toEqual([]);
    expect(recorder.ofKind('user').map((item) => item.text)).toEqual(['say hello']);
    // The fake echoes what the agent heard.
    expect(recorder.ofKind('assistant')[0]?.text).toContain('End this turn with the result');
});
