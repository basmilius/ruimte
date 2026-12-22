import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeClaude, ManualClock, type FakeCli } from '@adecore/agents/testing';
import { MAX_OPENED_PER_CALLER } from '../agent-calls/depth.ts';
import { projectOverlays } from '../projects/overlays.ts';
import { projectLinks } from '../projects/project-file-test-helpers.ts';
import { ProjectStore } from '../projects/project-store.ts';
import { bootTestDaemon, invokeTool, turnsOf, type TestDaemon } from '../testing/test-daemon.ts';

let root: string;
let home: string;
let folder: string;
let projectId: string;
let store: ProjectStore;
let daemons: TestDaemon[];
let slowPromptRead: ReturnType<typeof Promise.withResolvers<void>>;

beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'ruimte-hidden-agents-'));
    home = join(root, 'home');
    folder = join(root, 'repo');
    await mkdir(folder);
    store = new ProjectStore(home, projectLinks(), projectOverlays(home));
    const opened = await store.openProject({ folder });
    projectId = opened.summary.projectId;
    await store.save(projectId, opened.document.rev, {
        name: 'repo',
        color: '#123456',
        views: [{ kind: 'chat', id: 'chat-lead', name: 'Lead', node: { provider: 'claude' } }]
    });
    daemons = [];
    slowPromptRead = Promise.withResolvers<void>();
});

afterEach(async () => {
    for (const daemon of daemons) {
        await daemon.stop();
    }
    store.closeAll();
    await rm(root, { recursive: true, force: true });
});

/* The fake, which also says when it read the prompt that keeps its turn open. */
const claudeCli: FakeCli = (io) => {
    const program = fakeClaude(io);

    return {
        onLine: (line) => {
            program.onLine(line);
            const frame = JSON.parse(line) as { type?: string; message?: { content?: Array<{ text?: string }> } };

            if (frame.type === 'user' && frame.message?.content?.[0]?.text?.split('\n').includes('slow')) {
                slowPromptRead.resolve();
            }
        }
    };
};

async function boot(): Promise<TestDaemon> {
    const daemon = await bootTestDaemon({ home, store, clock: new ManualClock(), installed: ['claude', 'codex'], claudeCli });
    daemons.push(daemon);
    return daemon;
}

async function leadIdle(daemon: TestDaemon): Promise<void> {
    await daemon.chats.create({ chatId: 'chat-lead', provider: 'claude', cwd: folder });
    await daemon.chats.send('chat-lead', 'plan');
    await daemon.until(
        () =>
            daemon.chats
                .get('chat-lead')
                ?.thread.list()
                .some((item) => item.kind === 'turn' && item.state === 'done') === true
    );
}

async function delegate(daemon: TestDaemon, caller = 'chat-lead', prompt = 'count primes'): Promise<{ childId: string; taskId: string }> {
    const lines = await invokeTool(daemon, caller, 'agent_start', { cli: 'codex', model: 'gpt-6.1-sol', task: 'Primes', prompt });
    const fields = lines[0]!.split('\t');
    expect(fields.slice(1, 5)).toEqual(['chat', '-', 'codex', '-']);
    return { childId: fields[0]!, taskId: fields[5]! };
}

test('a chat view delegates to the requested provider and model without adding a view or canvas', async () => {
    const daemon = await boot();
    await leadIdle(daemon);
    const before = await store.read(projectId);
    const revision = await store.revision(projectId);
    const { childId, taskId } = await delegate(daemon);
    await daemon.until(() => daemon.tasks.get(taskId)?.wake === 'sent');
    await daemon.worker.settled();

    expect(await store.read(projectId)).toEqual(before);
    expect(await store.revision(projectId)).toBe(revision);
    expect(store.index.locate(childId)).toEqual({ projectId, folder, standing: 'hidden', canvasId: null });
    expect(store.index.sourcesFor(childId)).toEqual([]);
    expect(store.index.agentSource(childId)).toEqual({ id: childId, kind: 'chat', title: 'Primes' });
    expect(daemon.chats.get(childId)?.info).toMatchObject({ provider: 'codex', selection: { model: 'gpt-6.1-sol' } });
    const row = daemon.chats
        .get('chat-lead')
        ?.thread.list()
        .find((item) => item.kind === 'subagent');
    expect(row).toMatchObject({ origin: 'ruimte', childId, status: 'done' });
    if (row?.kind !== 'subagent') {
        throw new Error('No subagent row');
    }
    const page = await daemon.chats.subagent('client', { chatId: 'chat-lead', toolUseId: row.toolUseId });
    expect(page.items.some((item) => item.kind === 'assistant' && item.text.includes('count primes'))).toBe(true);
    expect(daemon.tasks.get(taskId)?.result?.text).toContain('count primes');
    expect(daemon.host.starts.openedCount('chat-lead')).toBe(0);
});

test.each([
    {
        name: 'inherited full access',
        parentMode: 'full-access',
        requested: undefined,
        clientMode: 'supervised',
        expected: 'full-access',
        policy: 'never danger-full-access'
    },
    {
        name: 'an explicitly narrower mode',
        parentMode: 'full-access',
        requested: 'supervised',
        clientMode: 'full-access',
        expected: 'supervised',
        policy: 'untrusted read-only'
    },
    {
        name: 'the parent ceiling',
        parentMode: 'supervised',
        requested: undefined,
        clientMode: 'full-access',
        expected: 'supervised',
        policy: 'untrusted read-only'
    }
] as const)('a client opening before the outbox preserves $name', async ({ parentMode, requested, clientMode, expected, policy }) => {
    const daemon = await boot();
    await daemon.chats.create({ chatId: 'chat-lead', provider: 'claude', cwd: folder, runtimeMode: parentMode });
    const lines = await invokeTool(daemon, 'chat-lead', 'agent_start', {
        cli: 'codex',
        model: 'gpt-6.1-sol',
        task: 'Review',
        prompt: 'Read the project without changing files',
        ...(requested === undefined ? {} : { mode: requested })
    });
    const [childId, , , , , taskId] = lines[0]!.split('\t');
    await daemon.chats.create({ chatId: childId!, provider: 'codex', cwd: folder, runtimeMode: clientMode });
    await daemon.until(
        () =>
            daemon.chats
                .get(childId!)
                ?.thread.list()
                .some((item) => item.kind === 'turn' && item.state === 'done') === true
    );
    expect(daemon.chats.get(childId!)?.info).toMatchObject({ runtimeMode: expected, model: `gpt-6.1-sol ${policy}` });

    await daemon.until(() => daemon.tasks.get(taskId!)?.wake === 'sent');
    await daemon.worker.settled();
    expect(
        daemon.chats
            .get(childId!)
            ?.thread.list()
            .filter((item) => item.kind === 'turn')
    ).toHaveLength(1);
});

test('hidden agent and team previews leave no sessions, records or project writes', async () => {
    const daemon = await boot();
    const revision = await store.revision(projectId);
    const agent = await invokeTool(daemon, 'chat-lead', 'agent_start', { cli: 'codex', model: 'gpt-6.1-sol', prompt: 'count', dry_run: true });
    expect(agent).toEqual(['dry-run\tchat\t-\tcodex\t-']);
    const team = await invokeTool(daemon, 'chat-lead', 'agent_team', {
        label: 'Counters',
        roles: JSON.stringify([{ title: 'Counter', prompt: 'count', provider: 'codex', model: 'gpt-6.1-sol' }]),
        dry_run: true
    });
    expect(team).toEqual(['dry-run\tchat\tCounter\t-\tcodex\t-']);
    expect(store.hiddenAgents.inProject(projectId)).toEqual([]);
    expect(daemon.outbox.list()).toEqual([]);
    expect(await store.revision(projectId)).toBe(revision);
});

test('a hidden team returns all results in one wake without a group on a canvas', async () => {
    const daemon = await boot();
    await leadIdle(daemon);
    const lines = await invokeTool(daemon, 'chat-lead', 'agent_team', {
        label: 'Counters',
        task: true,
        roles: JSON.stringify([
            { title: 'Counter', prompt: 'count primes', provider: 'codex', model: 'gpt-6.1-sol' },
            { title: 'Checker', prompt: 'check primes', provider: 'claude' }
        ])
    });
    expect(lines).toHaveLength(3);
    const taskIds = lines.slice(0, 2).map((line) => line.split('\t')[6]!);
    await daemon.until(() => taskIds.every((id) => daemon.tasks.get(id)?.wake === 'sent'));
    await daemon.worker.settled();
    expect((await store.read(projectId)).views.map((view) => view.id)).toEqual(['chat-lead']);
    expect(store.hiddenAgents.inProject(projectId)).toHaveLength(2);
    const wakes = daemon.chats
        .get('chat-lead')
        ?.thread.list()
        .filter((item) => item.kind === 'turn' && item.taskIds !== undefined);
    expect(wakes).toHaveLength(1);
    expect(wakes?.[0]).toMatchObject({ taskIds });
});

test('queued hidden agents and their lineage survive a restart of the machine', async () => {
    const first = await boot();
    await leadIdle(first);
    // Held, so the machine goes down with the start still owed.
    first.worker.stop();
    const { childId, taskId } = await delegate(first);
    await first.stop();
    daemons = [];
    store.closeAll();
    store = new ProjectStore(home, projectLinks(), projectOverlays(home));
    await store.warmIndex();
    const second = await boot();
    expect(store.index.locate(childId)).toEqual({ projectId, folder, standing: 'hidden', canvasId: null });
    expect(second.lineage.startedBy(childId)).toBe('chat-lead');
    expect(second.lineage.depthOf(childId)).toBe(1);
    await second.until(() => second.tasks.get(taskId)?.wake === 'sent');
    await second.worker.settled();
    expect(second.tasks.get(taskId)?.status).toBe('done');
    expect((await store.read(projectId)).views).toHaveLength(1);
});

test('a hidden chat can open a hidden helper and is held to the same depth and permission limits', async () => {
    const daemon = await boot();
    const { childId } = await delegate(daemon);
    const grandchild = await delegate(daemon, childId);
    expect(daemon.lineage.depthOf(grandchild.childId)).toBe(2);
    expect(daemon.tasks.get(grandchild.taskId)?.parentId).toBe(childId);
    expect((await invokeTool(daemon, grandchild.childId, 'agent_start', { cli: 'codex' }))[0]).toStartWith('refused\ttoo-deep\t');
    expect((await invokeTool(daemon, childId, 'agent_start', { cli: 'codex', mode: 'full-access' }))[0]).toStartWith('refused\tmode-above-parent\t');
});

test('a hidden agent accepts a follow-up task from its parent', async () => {
    const daemon = await boot();
    await leadIdle(daemon);
    const { childId, taskId } = await delegate(daemon);
    await daemon.until(() => daemon.tasks.get(taskId)?.wake === 'sent');
    await daemon.worker.settled();
    const lines = await invokeTool(daemon, 'chat-lead', 'task_new', { id: childId, prompt: 'check the count' });
    const followup = lines[0]!.split('\t')[1]!;
    await daemon.until(() => daemon.tasks.get(followup)?.wake === 'sent');
    await daemon.worker.settled();
    expect(daemon.tasks.get(followup)?.result?.text).toContain('check the count');
});

/* A hidden agent in a turn its CLI keeps open until the next thing it is told. */
async function workingOnMenus(daemon: TestDaemon): Promise<{ childId: string; taskId: string }> {
    const lines = await invokeTool(daemon, 'chat-lead', 'agent_start', { cli: 'claude', task: 'Menus', prompt: 'slow' });
    const [childId = '', , , , , taskId = ''] = lines[0]!.split('\t');
    // The turn is running before its CLI is up, and a correction sent then waits for the end of a turn that never comes.
    await slowPromptRead.promise;

    return { childId, taskId };
}

test('a correction joins the running turn of a hidden agent, and the result wakes the parent once', async () => {
    const daemon = await boot();
    await leadIdle(daemon);
    const { childId, taskId } = await workingOnMenus(daemon);

    const [answer] = await invokeTool(daemon, 'chat-lead', 'notify', { id: childId, text: 'use submenus' });
    expect(answer).toContain('that result wakes you');
    await daemon.until(() => daemon.tasks.get(taskId)?.wake === 'sent');
    await daemon.worker.settled();

    expect(daemon.notices.waiting(childId)).toEqual([]);
    expect(daemon.tasks.get(taskId)).toMatchObject({ status: 'done' });
    expect(daemon.tasks.get(taskId)?.result?.text).toContain('use submenus');
    expect(turnsOf(daemon, 'chat-lead').filter((turn) => (turn.taskIds ?? []).includes(taskId))).toHaveLength(1);
});

test('a correction the running turn did not take opens a turn of its own before the task settles', async () => {
    const daemon = await boot();
    await leadIdle(daemon);
    spyOn(daemon.chats, 'steerMessages').mockResolvedValue(false);
    const { childId, taskId } = await workingOnMenus(daemon);
    await invokeTool(daemon, 'chat-lead', 'notify', { id: childId, text: 'use submenus' });
    await daemon.chats.send(childId, 'carry on', { delivery: 'steer' });
    await daemon.until(() => daemon.tasks.get(taskId)?.wake === 'sent');
    await daemon.worker.settled();

    expect(turnsOf(daemon, childId).at(-1)).toMatchObject({ state: 'done', messageFrom: ['chat-lead'] });
    expect(daemon.tasks.get(taskId)?.result?.text).toContain('use submenus');
    expect(turnsOf(daemon, 'chat-lead').filter((turn) => (turn.taskIds ?? []).includes(taskId))).toHaveLength(1);
});

test('queued hidden agents count toward the concurrent agent limit', async () => {
    const daemon = await boot();
    // Held, so every start stays owed.
    daemon.worker.stop();
    for (let i = 0; i < MAX_OPENED_PER_CALLER; i++) {
        await delegate(daemon);
    }
    expect((await invokeTool(daemon, 'chat-lead', 'agent_start', { cli: 'codex' }))[0]).toStartWith('refused\ttoo-many-agents\t');
});

test('a chat node on a canvas keeps its design agent hidden, shows its task in its own thread and ends it when the node goes', async () => {
    const node = { id: 'chat-node', kind: 'chat' as const, title: 'Lead', provider: 'claude', x: 0, y: 0, w: 560, h: 360 };
    await store.mutate(projectId, (content) => ({
        content: { ...content, views: [...content.views, { kind: 'canvas', id: 'main', name: 'Canvas', nodes: [node], texts: [], edges: [], layouts: [] }] },
        result: undefined
    }));
    const daemon = await boot();
    await daemon.chats.create({ chatId: 'chat-node', provider: 'claude', cwd: folder });
    const before = await store.read(projectId);

    const lines = await invokeTool(daemon, 'chat-node', 'agent_start', { cli: 'codex', task: 'Screens', prompt: 'slow', design: true });
    const [childId] = lines[0]!.split('\t');
    await daemon.until(() => daemon.chats.get(childId!)?.info.activeTurnId != null);

    expect(await store.read(projectId)).toEqual(before);
    expect(store.index.locate(childId!)).toEqual({ projectId, folder, standing: 'hidden', canvasId: null });
    expect(store.hiddenAgents.get(childId!)).toMatchObject({ openedBy: 'chat-node', design: '.ruimte/private/designs/screens' });
    expect(
        daemon.chats
            .get('chat-node')
            ?.thread.list()
            .find((item) => item.kind === 'subagent')
    ).toMatchObject({ origin: 'ruimte', childId });

    await store.mutate(projectId, (content) => ({
        content: { ...content, views: content.views.map((view) => (view.kind === 'canvas' ? { ...view, nodes: [] } : view)) },
        result: undefined
    }));
    await daemon.until(() => daemon.enqueued.some((work) => work.kind === 'end-children'));
    await daemon.worker.settled();

    expect(daemon.chats.get(childId!)?.info.activeTurnId).toBeNull();
    expect(store.hiddenAgents.get(childId!)).toBeUndefined();
    expect(store.index.locate(childId!)).toBeNull();
});
