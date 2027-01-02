import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { claudeProjectSlug } from '@adecore/agents/chat';
import { createClaudeProvider } from '@adecore/agents/providers';
import { ManualClock, testAccounts } from '@adecore/agents/testing';
import { OUTSIDE_CHECKOUT } from '../projects/project-file-test-helpers.ts';
import type { ProjectStore } from '../projects/project-store.ts';
import { createAnthropicClaudeApiProvider } from '../providers/anthropic-claude-api-provider.ts';
import { AnthropicClaudeApiService } from '../providers/anthropic-claude-api-service.ts';
import { canvasContent } from '../testing/canvas-content.ts';
import { bootTestDaemon, releasedProject, stopAll, type TestDaemon } from '../testing/test-daemon.ts';
import { sayAndSettle } from './lead-chat-test-helpers.ts';
import { newScratchChat } from './scratch-project.ts';

const CONTENT = canvasContent([
    { id: 'chat-one', kind: 'chat', title: 'One', x: 0, y: 0, w: 560, h: 640, provider: 'claude' },
    { id: 'chat-two', kind: 'chat', title: 'Two', x: 600, y: 0, w: 560, h: 640, provider: 'claude' },
    { id: 'terminal-one', kind: 'terminal', title: 'Shell', x: 0, y: 700, w: 560, h: 360 }
]);

let root: string;
let folder: string;
let store: ProjectStore;
let projectId: string;
let daemon: TestDaemon;
let memory: string;

beforeEach(async () => {
    let home: string;
    ({ root, home, folder, store, projectId } = await releasedProject('ruimte-shared-memory-', CONTENT));
    const env = { PATH: process.env.PATH, HOME: home, USERPROFILE: home };
    const personal = join(root, 'claude_personal');
    const accounts = await testAccounts({
        home,
        env,
        accounts: { claude_personal: { kind: 'claude', label: 'Personal', home: personal } },
        folders: new Set([personal])
    });
    const claudeApi = new AnthropicClaudeApiService(async () => Response.json({ data: [{ id: 'claude-sonnet-example', line: 'sonnet' }] }));
    await claudeApi.load(home);
    await claudeApi.configure('sk-ant-test-only');
    daemon = await bootTestDaemon({
        home,
        store,
        clock: new ManualClock(),
        accounts,
        env,
        providers: [createAnthropicClaudeApiProvider(claudeApi, createClaudeProvider())]
    });
    memory = join(home, '.claude', 'projects', claudeProjectSlug(await realpath(folder)), 'memory');
});

afterEach(() => stopAll([daemon], store, root));

/* The memory folder the last chat CLI was started with; null when nobody named one. */
function startedWith(): string | null {
    const command = daemon.chatCommands.at(-1)!;
    const at = command.indexOf('--settings');

    return at === -1 ? null : ((JSON.parse(command[at + 1]!) as { autoMemoryDirectory?: string }).autoMemoryDirectory ?? null);
}

test('leaves the memory of a chat to Claude until a person turns the switch on, and again once it is off', async () => {
    await daemon.chats.create({ chatId: 'chat-one', provider: 'claude', cwd: folder });
    await sayAndSettle(daemon, 'chat-one', 'hello');
    expect(startedWith()).toBeNull();

    await daemon.setSwitches({ shareClaudeMemory: true });
    await sayAndSettle(daemon, 'chat-one', 'hello again');
    expect(startedWith()).toBe(memory);

    await daemon.setSwitches({ shareClaudeMemory: false });
    await sayAndSettle(daemon, 'chat-one', 'and once more');
    expect(startedWith()).toBeNull();
    expect(daemon.chatCommands).toHaveLength(3);
});

test('gives a chat on another account and one in another folder of the project the memory of the default account', async () => {
    const elsewhere = join(folder, 'packages');
    await mkdir(elsewhere);
    await daemon.setSwitches({ shareClaudeMemory: true });

    await daemon.chats.create({ chatId: 'chat-one', provider: 'claude', cwd: folder, account: 'claude_personal' });
    await sayAndSettle(daemon, 'chat-one', 'hello');
    expect(daemon.chatEnvs.at(-1)!.CLAUDE_CONFIG_DIR).toBe(join(root, 'claude_personal'));
    expect(startedWith()).toBe(memory);

    await daemon.chats.create({ chatId: 'chat-two', provider: 'claude', cwd: elsewhere });
    await sayAndSettle(daemon, 'chat-two', 'hello');
    expect(startedWith()).toBe(memory);
});

test('starts a Claude terminal on the same memory', async () => {
    await daemon.setSwitches({ shareClaudeMemory: true });
    await daemon.sessions.create({ sessionId: 'terminal-one', cols: 80, rows: 24, cwd: folder, agent: { kind: 'claude' } });

    const pty = daemon.adapter.forSession('terminal-one');
    const line = `${pty.options.env.RUIMTE_START_LINE ?? ''}${pty.input.join('')}`;
    expect(line).toContain(JSON.stringify({ autoMemoryDirectory: memory }));
});

test('leaves a loose chat and a chat on the Claude API their own memory', async () => {
    await daemon.setSwitches({ shareClaudeMemory: true });
    const { viewId } = await newScratchChat(store, {}, OUTSIDE_CHECKOUT);
    await daemon.chats.create({ chatId: viewId, provider: 'claude', cwd: join(store.scratchFolder, viewId) });
    await sayAndSettle(daemon, viewId, 'hello');
    expect(startedWith()).toBeNull();

    await daemon.chats.create({ chatId: 'chat-one', provider: 'anthropic-claude-api', cwd: folder });
    await sayAndSettle(daemon, 'chat-one', 'hello');
    expect(daemon.chatCommands).toHaveLength(2);
    expect(startedWith()).toBeNull();
});

test('keeps work of another machine out of the memory of the person', async () => {
    await daemon.setSwitches({ shareClaudeMemory: true });
    await daemon.lineage.put({ projectId, nodeId: 'chat-one', openedBy: 'peer:machine-a:parent', depth: 1, agent: true, peer: { machineId: 'machine-a' } });
    await daemon.chats.create({ chatId: 'chat-one', provider: 'claude', cwd: folder });
    await sayAndSettle(daemon, 'chat-one', 'hello');

    expect(startedWith()).toBeNull();
});
