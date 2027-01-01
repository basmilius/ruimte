import { beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { join, resolve } from 'node:path';
import { OutboxWorker } from '@adecore/agents/coordination';
import type { ChatItem, LaunchStatus } from '@ruimte/contracts';
import { OutboxStore, type OutboxEntry, type OutboxWork, type RunAfterSettleEntry } from '../outbox/outbox.ts';
import { tempHomes } from '../temp-home-test-helpers.ts';
import { settle as flush, turnOver } from '../testing/settle.ts';
import { AfterSettleLaunches, AfterSettleStore, type AfterSettleDeps } from './after-settle.ts';
import { LaunchError, type ResolvedLaunch } from './store.ts';

const WORKTREE = resolve('/worktrees/repo-fix');

interface FakeChat {
    info: Record<string, unknown>;
    items: ChatItem[];
}

let home: string;
let now: number;
let store: AfterSettleStore;
let chats: Map<string, FakeChat>;
let stored: Map<string, FakeChat>;
let entries: OutboxEntry[];
let notes: Array<{ chatId: string; noteId: string; note: string; preamble: string }>;
let started: Array<{ cwd: string; worktree: string }>;
let approved: boolean;
let running: boolean;
let worktrees: string[];
let peerChats: Set<string>;
let finish: (status: Partial<LaunchStatus>) => void;
let ended: Promise<LaunchStatus> | null;
let woken: string[];
let tested: string[];
let settle: AfterSettleLaunches;

function turn(id: string, state: 'running' | 'done' | 'aborted' | 'error', endedAt: number | null = 2_000): ChatItem {
    return { id, kind: 'turn', createdAt: 1_000, turnId: id, state, endedAt } as unknown as ChatItem;
}

function chat(overrides: Record<string, unknown> = {}, items: ChatItem[] = [turn('turn-1', 'done')]): FakeChat {
    return { info: { cwd: join(WORKTREE, 'src'), activeTurnId: null, status: 'idle', ...overrides }, items };
}

/* The launch runs from now on until `finish`. */
function take(): Promise<LaunchStatus> {
    running = true;
    ended = new Promise<LaunchStatus>((resolve) => {
        finish = (status) => {
            running = false;
            ended = null;
            resolve({ stopped: false, exitCode: 0, ...status } as LaunchStatus);
        };
    });

    return ended;
}

function deps(): AfterSettleDeps {
    return {
        store,
        tests: {
            filesOf: async () => {
                tested.push(`files, ${started.length} started`);

                return { commit: 'c1', tree: 't1' };
            },
            running: (path, { name }) => void tested.push(`running ${path} ${name}`),
            waiting: (path) => void tested.push(`waiting ${path}`),
            held: (path) => void tested.push(`held ${path}`),
            lapsed: (path) => void tested.push(`lapsed ${path}`),
            ended: (path, _launch, files, { exitCode }) => void tested.push(`ended ${path} ${files?.tree} ${exitCode}`)
        },
        chats: {
            get: (chatId: string) => {
                const found = chats.get(chatId);
                return found === undefined ? undefined : { info: found.info, thread: { list: () => found.items } };
            },
            isLoading: () => false,
            loaded: async () => undefined,
            hasStored: async (chatId: string) => stored.has(chatId),
            create: async ({ chatId }: { chatId: string }) => chats.set(chatId, stored.get(chatId)!),
            deliverNote: async (chatId: string, delivery: { noteId: string; note: string; preamble: string }) => {
                if (notes.some((note) => note.chatId === chatId && note.noteId === delivery.noteId)) {
                    return false;
                }
                notes.push({ chatId, ...delivery });
                return true;
            }
        } as unknown as AfterSettleDeps['chats'],
        launches: {
            inWorktree: async (projectId: string, launchId: string, folder: string) =>
                ({ projectId, folder: '/repo', launch: { id: launchId, name: 'Run tests', kind: 'task' }, cwd: folder, approved }) as unknown as ResolvedLaunch
        },
        runner: {
            startIn: async (resolved, worktree) => {
                if (running) {
                    return { outcome: 'running' };
                }
                started.push({ cwd: resolved.cwd, worktree });
                return { outcome: 'started', ended: take() };
            },
            ended: () => ended
        },
        projectOf: (chatId) => (chats.has(chatId) ? 'p1' : null),
        isPeerChat: (chatId) => peerChats.has(chatId),
        folderOf: (projectId) => (projectId === 'p1' ? '/repo' : null),
        worktreesOf: async () => worktrees,
        pathInRepo: async () => '',
        ofKind: () => entries as RunAfterSettleEntry[],
        enqueue: async (projectId: string, target: string, work: OutboxWork) => {
            entries.push({ ...work, id: `entry-${entries.length}`, projectId, target, createdAt: now, attempts: 0, notBefore: now } as OutboxEntry);
        },
        wake: (chatId) => void woken.push(chatId)
    };
}

function tell(chatId: string): void {
    settle.chatEvent({ event: 'chat.event', payload: { chatId, event: { type: 'info' } } } as never);
}

/* The outbox writes its entries to disk, so this lets the event loop turn until it got there. */
async function until(check: () => boolean): Promise<void> {
    while (!check()) {
        await turnOver();
    }
}

async function choose(launchId: string | null, at = 1_500): Promise<void> {
    now = at;
    await store.choose('p1', launchId);
}

const newHome = tempHomes('ruimte-after-settle-');

beforeEach(async () => {
    home = await newHome();
    now = 0;
    store = new AfterSettleStore({ path: join(home, 'launch-after-settle.json'), now: () => now });
    chats = new Map();
    stored = new Map();
    entries = [];
    notes = [];
    started = [];
    approved = true;
    running = false;
    worktrees = [WORKTREE];
    peerChats = new Set();
    finish = () => undefined;
    ended = null;
    woken = [];
    tested = [];
    settle = new AfterSettleLaunches(deps());
});

describe('owing a run when a worktree chat settles', () => {
    test('a streamed delta or a project without a chosen task asks nothing further, the peer check included', async () => {
        const asked: string[] = [];
        settle = new AfterSettleLaunches({
            ...deps(),
            isPeerChat: (chatId) => {
                asked.push(chatId);
                return false;
            }
        });
        chats.set('chat-1', chat());
        tell('chat-1');
        await flush();

        expect(asked).toEqual([]);

        await choose('run-tests');
        settle.chatEvent({ event: 'chat.event', payload: { chatId: 'chat-1', event: { type: 'delta', itemId: 'a', text: 'x' } } } as never);
        await flush();

        expect(asked).toEqual([]);
        expect(entries).toEqual([]);

        tell('chat-1');
        await flush();

        expect(asked).toEqual(['chat-1']);
        expect(entries).toHaveLength(1);
    });

    test('a turn that ended done in a worktree owes one run, however often the chat says so', async () => {
        await choose('run-tests');
        chats.set('chat-1', chat());
        tell('chat-1');
        tell('chat-1');
        await flush();
        expect(entries).toMatchObject([
            { kind: 'run-after-settle', target: 'chat-1', payload: { turnId: 'turn-1', launchId: 'run-tests', worktree: WORKTREE } }
        ]);
        tell('chat-1');
        await flush();
        expect(entries).toHaveLength(1);
    });

    test('nothing is owed while anything still holds the chat', async () => {
        await choose('run-tests');
        const holds: FakeChat[] = [
            chat({ activeTurnId: 'turn-2' }),
            chat({ status: 'needs-you' }),
            chat({ goal: { objective: 'Ship', status: 'active' } }),
            chat({ background: [{ id: 'bg-1', description: 'dev server' }] }),
            chat({ queue: [{ id: 'q-1' }] }),
            chat({ delegating: true }),
            chat({}, [turn('turn-1', 'aborted')]),
            chat({}, [turn('turn-1', 'error')]),
            chat({}, [turn('turn-1', 'done'), { id: 'sub-1', kind: 'subagent', background: true, status: 'running', origin: 'cli' } as unknown as ChatItem])
        ];
        holds.forEach((held, i) => chats.set(`chat-${i}`, held));
        for (const chatId of chats.keys()) {
            tell(chatId);
        }
        await flush();
        expect(entries).toEqual([]);
    });

    test('a chat outside a worktree, a project without a choice and a turn before the choice owe nothing', async () => {
        chats.set('chat-1', chat({ cwd: '/repo/src' }));
        chats.set('chat-2', chat());
        tell('chat-2');
        await flush();
        expect(entries).toEqual([]);
        await choose('run-tests', 2_500);
        tell('chat-1');
        tell('chat-2');
        await flush();
        expect(entries).toEqual([]);
    });
});

describe('worktrees that cannot be read', () => {
    test('the next event of the turn asks again', async () => {
        const error = spyOn(console, 'error').mockImplementation(() => undefined);
        let broken = true;

        settle = new AfterSettleLaunches({
            ...deps(),
            worktreesOf: async () => {
                if (broken) {
                    throw new Error('git was killed');
                }
                return worktrees;
            }
        });

        try {
            await choose('run-tests');
            chats.set('chat-1', chat());
            tell('chat-1');
            await flush();
            expect(entries).toEqual([]);
            expect(error).toHaveBeenCalledTimes(1);
            broken = false;
            tell('chat-1');
            await flush();
            expect(entries).toHaveLength(1);
        } finally {
            error.mockRestore();
        }
    });
});

describe('a chat another machine gave its task', () => {
    test('owes nothing when it settles in a worktree', async () => {
        await choose('run-tests');
        chats.set('chat-1', chat());
        peerChats.add('chat-1');
        tell('chat-1');
        await flush();
        expect(entries).toEqual([]);
    });

    test('starts nothing from an entry that was owed before it was known as such', async () => {
        await choose('run-tests');
        chats.set('chat-1', chat());
        tell('chat-1');
        await flush();
        peerChats.add('chat-1');
        await settle.handle(entries[0] as RunAfterSettleEntry);
        expect(started).toEqual([]);
        expect(notes).toEqual([]);
    });
});

describe('running it', () => {
    async function owed(): Promise<RunAfterSettleEntry> {
        await choose('run-tests');
        chats.set('chat-1', chat());
        tell('chat-1');
        await flush();
        return entries[0] as RunAfterSettleEntry;
    }

    test('starts in the project folder of the worktree and notes the start and the exit code without a wake', async () => {
        const entry = await owed();
        await settle.handle(entry);
        expect(started).toEqual([{ cwd: WORKTREE, worktree: WORKTREE }]);
        expect(notes.map((note) => note.note)).toEqual(['Run tests started in this worktree after this turn.']);
        finish({ state: 'exited', exitCode: 1 });
        await flush();
        expect(notes.at(-1)).toMatchObject({
            noteId: 'after-settle-turn-1-ended',
            note: 'Run tests ended with exit code 1.',
            preamble: expect.stringContaining('launch_read run-tests')
        });
    });

    test('the worktree hears what ran on the files from before the start, and how it ended', async () => {
        await settle.handle(await owed());
        finish({ exitCode: 1 });
        await flush();

        expect(tested).toEqual([`lapsed ${WORKTREE}`, 'files, 0 started', `running ${WORKTREE} Run tests`, `ended ${WORKTREE} t1 1`]);
    });

    test('the worktree hears that its run waits for its turn, and once that no longer comes', async () => {
        void take();
        const entry = await owed();
        await settle.handle(entry);
        expect(tested.at(-1)).toBe(`waiting ${WORKTREE}`);

        await choose(null);
        await settle.handle(entry);
        expect(tested.at(-1)).toBe(`lapsed ${WORKTREE}`);
    });

    test('runs once per settled turn, across a restart too', async () => {
        const entry = await owed();
        await settle.handle(entry);
        await settle.handle(entry);
        expect(started).toHaveLength(1);
        store = new AfterSettleStore({ path: join(home, 'launch-after-settle.json'), now: () => now });
        settle = new AfterSettleLaunches(deps());
        await settle.handle(entry);
        entries = [];
        tell('chat-1');
        await flush();
        expect(started).toHaveLength(1);
        expect(entries).toEqual([]);
    });

    test('a later turn that settles runs it again', async () => {
        await settle.handle(await owed());
        finish({ exitCode: 0 });
        chats.set('chat-1', chat({}, [turn('turn-1', 'done'), turn('turn-2', 'done', 3_000)]));
        tell('chat-1');
        await flush();
        await settle.handle(entries.at(-1) as RunAfterSettleEntry);
        expect(started).toHaveLength(2);
    });

    test('without the approval for worktrees nothing starts, and the chat hears it waits on a person', async () => {
        approved = false;
        await settle.handle(await owed());
        expect(started).toEqual([]);
        expect(notes.map((note) => note.noteId)).toEqual(['after-settle-turn-1-held']);
        expect(tested.at(-1)).toBe(`held ${WORKTREE}`);
    });

    test('a task that will not start leaves the chat a note saying why', async () => {
        const entry = await owed();
        settle = new AfterSettleLaunches({
            ...deps(),
            runner: { startIn: () => Promise.reject(new Error('backend is not a folder')), ended: () => null }
        });
        await settle.handle(entry);
        expect(notes).toMatchObject([{ noteId: 'after-settle-turn-1-failed', note: expect.stringContaining('backend is not a folder') }]);
    });

    test('a launch that already runs is waited for, and the chat is told once', async () => {
        void take();
        const entry = await owed();

        expect(await settle.handle(entry)).toBe('wait');
        expect(await settle.handle(entry)).toBe('wait');
        expect(started).toEqual([]);
        expect(notes.map((note) => note.noteId)).toEqual(['after-settle-turn-1-waits']);
        expect(woken).toEqual([]);

        finish({});
        await flush();
        expect(woken).toContain('chat-1');

        await settle.handle(entry);
        expect(started).toHaveLength(1);
    });

    test('a run that waits lapses once its chat takes another turn', async () => {
        void take();
        const entry = await owed();
        await settle.handle(entry);
        chats.set('chat-1', chat({ activeTurnId: 'turn-2' }, [turn('turn-1', 'done'), turn('turn-2', 'running', null)]));
        finish({});

        expect(await settle.handle(entry)).toBeUndefined();
        expect(started).toEqual([]);
    });

    test('a run that waits lapses when its worktree went or another task was chosen', async () => {
        void take();
        const entry = await owed();
        await settle.handle(entry);
        finish({});
        worktrees = [];
        expect(await settle.handle(entry)).toBeUndefined();

        worktrees = [WORKTREE];
        await choose('run-build');
        expect(await settle.handle(entry)).toBeUndefined();
        expect(started).toEqual([]);
    });

    test('a start that meets a closing project stays owed', async () => {
        const entry = await owed();
        settle = new AfterSettleLaunches({
            ...deps(),
            runner: { startIn: () => Promise.reject(new LaunchError('launch-closed', 'The project is closing')), ended: () => null }
        });

        expect(await settle.handle(entry)).toBe('wait');
        expect(notes).toEqual([]);
        expect(store.handledTurn('chat-1')).toBeNull();
    });

    test('worktrees that settle together run in turn, across a restart of the machine', async () => {
        const second = resolve('/worktrees/repo-docs');
        const third = resolve('/worktrees/repo-ios');
        worktrees = [WORKTREE, second, third];
        const everyChat = [
            ['chat-1', chat()],
            ['chat-2', chat({ cwd: second })],
            ['chat-3', chat({ cwd: third })]
        ] as const;

        const boot = async (): Promise<OutboxWorker<OutboxWork>> => {
            const outbox = new OutboxStore(home);
            await outbox.load();
            const worker = new OutboxWorker<OutboxWork>({ store: outbox });
            settle = new AfterSettleLaunches({
                ...deps(),
                ofKind: (kind) => outbox.ofKind(kind),
                enqueue: (projectId, target, work) => worker.enqueue(projectId, target, work),
                wake: (chatId) => worker.wake(chatId)
            });
            worker.handle('run-after-settle', (entry) => settle.handle(entry));
            worker.start();

            return worker;
        };

        await choose('run-tests');
        let worker = await boot();

        for (const [chatId, settled] of everyChat) {
            chats.set(chatId, settled);
            tell(chatId);
            await flush();
            await worker.settled();
        }

        await until(() => notes.filter((note) => note.noteId.endsWith('-waits')).length === 2);
        expect(started.map((run) => run.worktree)).toEqual([WORKTREE]);

        finish({ exitCode: 1 });
        await until(() => started.length === 2);

        // The machine goes down with the second run under way and nobody opened the chats again yet.
        await worker.settled();
        worker.stop();
        finish({ exitCode: null });
        chats = new Map();
        stored = new Map(everyChat);
        worker = await boot();
        await until(() => started.length === 3);
        await worker.settled();
        worker.stop();

        expect(started.map((run) => run.worktree).toSorted()).toEqual([WORKTREE, second, third].toSorted());
    });

    test('a pending run lapses when the worktree went or a person chose another task or none', async () => {
        const entry = await owed();
        worktrees = [];
        await settle.handle(entry);
        await choose('run-build');
        worktrees = [WORKTREE];
        await settle.handle(entry);
        await choose(null);
        await settle.handle(entry);
        expect(started).toEqual([]);
        expect(notes).toEqual([]);
        expect(store.handledTurn('chat-1')).toBeNull();
    });

    test('a chat that left its project takes what it ran along', async () => {
        await settle.handle(await owed());
        store.places('p1', new Set());
        expect(store.handledTurn('chat-1')).toBeNull();
    });
});
