import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { join } from 'node:path';
import { ChatError } from '@adecore/agents/chat';
import { AccountError } from '@adecore/agents/providers';
import { FakeWatch } from '@adecore/agents/testing';
import type { AgentRoutine, ChatConfigurePayload, LaunchConfigEntry } from '@ruimte/contracts';
import { launchSessionIdOf, LaunchRunner } from '../launches/runner.ts';
import { managerSessions } from '../launches/sessions.ts';
import type { LaunchStore } from '../launches/store.ts';
import { launchStoreFor } from '../launches/test-helpers.ts';
import { referenceNote, type Reference } from '../projects/references.ts';
import { FakePtyAdapter } from '../pty/fake-pty.ts';
import type { RoutineLaunches } from '../routines/routines.ts';
import { CommandApprovals } from '../sessions/command-approvals.ts';
import { SessionManager } from '../sessions/manager.ts';
import { OPEN_BOUNDS } from '../sessions/open-bounds-test-helpers.ts';
import { TEST_GIT_BASH } from '../sessions/test-helpers.ts';
import { tempHomes } from '../temp-home-test-helpers.ts';
import { adaptRunChat, continuedBrief, endRunProcess, routineLaunches, type AdaptableChats, type RunChats } from './routines.ts';

const SKETCH: Reference = { id: 'sketch', kind: 'drawing', name: 'Sketch', canvas: null, sources: [] };

function lookup(id: string): Reference | null {
    return id === SKETCH.id ? SKETCH : null;
}

describe('the brief of a run that continues its chat', () => {
    test('names the views the prompt points at, since a wake carries no message of the person', () => {
        expect(continuedBrief('publish it', { references: ['sketch', 'gone'] }, lookup)).toBe(`publish it\n\n${referenceNote([SKETCH])}`);
    });

    test('stays as it was without picks', () => {
        expect(continuedBrief('publish it', undefined, lookup)).toBe('publish it');
    });
});

describe('setting the chat a routine continues to the routine as it is now', () => {
    const routine: AgentRoutine = {
        id: 'morning',
        kind: 'agent',
        title: 'Morning summary',
        prompt: 'Summarize what changed on main.',
        provider: 'claude',
        selection: { model: 'sonnet', options: { effort: 'high' } },
        mode: 'full-access',
        perRun: 'continue',
        schedule: { kind: 'weekly', days: [1], time: '09:00' },
        outputKey: 'morning'
    };

    function chatsWith(activeTurnId: string | null, configure: () => void = () => undefined): { chats: AdaptableChats; configured: ChatConfigurePayload[] } {
        const configured: ChatConfigurePayload[] = [];

        return {
            configured,
            chats: {
                get: (chatId) => (chatId === 'chat-run' ? { info: { provider: 'claude', activeTurnId } } : undefined),
                configure: (payload) => {
                    configure();
                    configured.push(payload);
                }
            }
        };
    }

    test('gives it the model, the mode and the account, and leaves out what the routine does not name', () => {
        const { chats, configured } = chatsWith(null);
        const { selection, ...unpicked } = routine;
        expect(adaptRunChat(chats, 'chat-run', routine, 'claude_work')).toBe(true);
        expect(adaptRunChat(chats, 'chat-run', unpicked, undefined)).toBe(true);
        expect(configured).toEqual([
            { chatId: 'chat-run', runtimeMode: 'full-access', selection, account: 'claude_work' },
            { chatId: 'chat-run', runtimeMode: 'full-access' }
        ]);
    });

    test('leaves a chat somebody is in as it is', () => {
        const { chats, configured } = chatsWith('turn-1');
        expect(adaptRunChat(chats, 'chat-run', routine, undefined)).toBe(true);
        expect(configured).toEqual([]);
    });

    test('takes a new chat for another CLI and for an account that cannot read the conversation, and tells any other refusal', () => {
        expect(adaptRunChat(chatsWith(null).chats, 'chat-run', { ...routine, provider: 'codex' }, undefined)).toBe(false);

        const refusing = (code: ConstructorParameters<typeof AccountError>[0]): AdaptableChats =>
            chatsWith(null, () => {
                throw new AccountError(code, 'refused');
            }).chats;

        expect(adaptRunChat(refusing('account-incompatible'), 'chat-run', routine, 'claude_work')).toBe(false);
        expect(() => adaptRunChat(refusing('account-off-in-project'), 'chat-run', routine, 'claude_work')).toThrow('refused');
    });

    test('keeps a chat that is on its way to another folder, since the turn itself is refused there', () => {
        const { chats } = chatsWith(null, () => {
            throw new ChatError('chat-busy', 'moving');
        });

        expect(adaptRunChat(chats, 'chat-run', routine, undefined)).toBe(true);
    });
});

describe('the launches a routine starts', () => {
    const newHome = tempHomes('ruimte-routine-launches-');
    const lint: LaunchConfigEntry = { id: 'lint', name: 'Lint', kind: 'task', command: 'bun lint', shared: false };
    const tests: LaunchConfigEntry = { id: 'tests', name: 'Tests', kind: 'task', command: 'bun test', shared: false };
    const all: LaunchConfigEntry = { id: 'all', name: 'All checks', kind: 'group', launches: ['lint', 'tests'], shared: false };
    let adapter: FakePtyAdapter;
    let manager: SessionManager;
    let store: LaunchStore;
    let runner: LaunchRunner;
    let launches: RoutineLaunches;

    const ptyOf = (launchId: string) => adapter.forSession(launchSessionIdOf('p1', launchId));

    async function startedRun(launchId: string): Promise<{ ended: Promise<{ exitCode: number; output: string }> }> {
        const run = await launches.run('p1', launchId);

        if (run.outcome !== 'started') {
            throw new Error(`The start answered ${run.outcome}`);
        }

        return { ended: run.ended.then(({ exitCode, output }) => ({ exitCode, output: new TextDecoder().decode(output) })) };
    }

    beforeEach(async () => {
        const home = await newHome();
        const approvals = new CommandApprovals(join(home, 'ruimte'));
        await approvals.load();
        store = launchStoreFor(home, approvals, new FakeWatch());
        adapter = new FakePtyAdapter();
        manager = new SessionManager({
            ...OPEN_BOUNDS,
            adapter,
            env: { PATH: '/usr/bin:/bin', HOME: home, SHELL: '/bin/zsh' },
            findGitBash: () => TEST_GIT_BASH
        });
        runner = new LaunchRunner({ store, sessions: managerSessions(manager, () => Promise.resolve(null)), checkCwd: () => Promise.resolve() });
        launches = routineLaunches(store, runner, async (sessionId) => (await manager.get(sessionId)?.plainText()) ?? '');
    });

    afterEach(() => {
        runner.close();
        store.closeAll();
        manager.killAll();
    });

    test('a group is approved once every launch it starts is', async () => {
        await store.save('p1', 0, [lint, tests, all], ['tests']);
        expect(await launches.approved('p1', 'all')).toBe(false);

        await runner.start('p1', 'tests', { actor: 'person', approve: true });
        expect(await launches.approved('p1', 'all')).toBe(true);
    });

    test('a group ends with its last launch, with the output of each and the code of the first that failed', async () => {
        await store.save('p1', 0, [lint, tests, all]);
        const { ended } = await startedRun('all');
        let over = false;
        void ended.then(() => {
            over = true;
        });

        ptyOf('tests').emit('12 pass');
        ptyOf('tests').exit(0);
        await runner.ended('p1', 'tests');
        await Bun.sleep(0);
        expect(over).toBe(false);

        ptyOf('lint').emit('1 warning');
        ptyOf('lint').exit(3);
        expect(await ended).toEqual({ exitCode: 3, output: '[Lint, exit code 3]\n1 warning\n\n[Tests, exit code 0]\n12 pass\n' });
    });

    test('a stop reaches every launch of the group, and the run ends with what they printed', async () => {
        await store.save('p1', 0, [lint, tests, all]);
        const run = await launches.run('p1', 'all');

        if (run.outcome !== 'started') {
            throw new Error(`The start answered ${run.outcome}`);
        }

        ptyOf('tests').emit('5 pass');
        await run.stop();
        expect([ptyOf('tests').typed.at(-1), ptyOf('lint').typed.at(-1)]).toEqual(['\x03', '\x03']);

        ptyOf('tests').exit(130);
        ptyOf('lint').exit(130);
        const { exitCode, output } = await run.ended;
        expect(exitCode).toBe(130);
        expect(new TextDecoder().decode(output)).toContain('5 pass');
    });

    test('a stop leaves a launch that ran before alone, and the run ends without it', async () => {
        await store.save('p1', 0, [lint, tests, all]);
        await runner.start('p1', 'tests', { actor: 'person', approve: true });
        const { typed } = ptyOf('tests');
        const run = await launches.run('p1', 'all');

        if (run.outcome !== 'started') {
            throw new Error(`The start answered ${run.outcome}`);
        }

        await run.stop();
        expect(ptyOf('tests').typed).toBe(typed);
        expect(ptyOf('lint').typed.at(-1)).toBe('\x03');

        ptyOf('lint').exit(130);
        expect((await run.ended).exitCode).toBe(130);
    });

    test('a launch that ended before its start answered still counts, alone and in a group', async () => {
        await store.save('p1', 0, [lint, tests, all]);
        const spawn = adapter.spawn.bind(adapter);
        spyOn(adapter, 'spawn').mockImplementation((options) => {
            const pty = spawn(options);
            queueMicrotask(() => adapter.spawned.at(-1)!.exit(0));

            return pty;
        });

        expect((await (await startedRun('lint')).ended).exitCode).toBe(0);
        expect((await (await startedRun('all')).ended).exitCode).toBe(0);
    });
});

describe('ending the CLI of a chat whose routine run ended', () => {
    function chatsWith(pid: number | null, restart: () => Promise<void> = async () => undefined): { chats: RunChats; restarted: string[] } {
        const restarted: string[] = [];

        return {
            restarted,
            chats: {
                get: (chatId) => (chatId === 'chat-run' ? { pid } : undefined),
                restart: async (chatId) => {
                    restarted.push(chatId);
                    await restart();
                }
            }
        };
    }

    test('ends the process of a chat that has one', async () => {
        const { chats, restarted } = chatsWith(4242);
        await endRunProcess(chats, 'chat-run');
        expect(restarted).toEqual(['chat-run']);
    });

    test('leaves a chat without a process, and one that left memory, alone', async () => {
        const { chats, restarted } = chatsWith(null);
        await endRunProcess(chats, 'chat-run');
        await endRunProcess(chats, 'chat-gone');
        expect(restarted).toEqual([]);
    });

    test('a chat that took up work again keeps its process, and any other failure is told', async () => {
        const busy = chatsWith(4242, async () => {
            throw new ChatError('chat-busy', 'Chat chat-run is still working');
        });
        await endRunProcess(busy.chats, 'chat-run');
        const broken = chatsWith(4242, async () => {
            throw new Error('The process would not end');
        });
        await expect(endRunProcess(broken.chats, 'chat-run')).rejects.toThrow('The process would not end');
    });
});
