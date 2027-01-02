/*
 * What `server/` of an extension does, held the same way against `createTestServer` (`test/server.test.ts`) and the
 * `ExtensionHost` of the machine with a real process (`apps/server/src/extensions/contract.integration.test.ts`).
 * Each world runs `poc.contract`'s own `server/` with the permissions a scenario asks for, answers `chats.send`,
 * answers `agents.run` with `Answer to <prompt>`, lists the one chat `chat-1`, reads it as `The thread` at seq 4 and as
 * `After <since>` with a `since`, holds the repository and the database of `HOLDS`, and starts a chat in `project`,
 * which the machine's world does with its own chat start and action registry. `project` has the canvas `probe-view` with
 * the node `probe-1` of the probe's own type `probe` (title `Probe`, data `{ count: 1 }`) and `other-1` of another extension.
 */
import { describe, expect, test } from 'bun:test';
import { EXTENSION_FILE_MAX_BYTES, EXTENSION_NODE_DATA_MAX_BYTES } from '@ruimte/contracts/extension-client';
import { EXTENSION_PROJECT_EVENTS, extensionProjectCalls, type ExtensionProjectEvent } from '@ruimte/contracts/extension-project-calls';
import { EXTENSION_KEY_MAX, EXTENSION_VALUE_MAX_BYTES } from '@ruimte/contracts/extension-storage';
import type * as Server from '../../../../packages/extension/server';
import { carried, uncarried } from '../server/carry';
import { HOLDS, type ActionAnswers, type OpenProjectWorld } from './project';

export const ID = 'poc.contract';

interface ServerWorld {
    project: string;
    /* A method of `server/`, answered as the client reads it. */
    call(method: string, ...args: unknown[]): Promise<Server.Result<unknown>>;
    /* The project in front of the client the next calls come from, `project` until this names another; null for none. */
    from(project: Server.ProjectInfo | null): void;
    /* A person choosing a field of the extension's settings for this machine, or of its section in the settings of a project. */
    chooses(key: string, value: Server.SettingValue, project?: string): Promise<void>;
    /* A machine event, as the machine hands it on. */
    fire(name: string, payload: object): void;
    /* An item of a chat came or changed under `seq`, as the chat's log numbers it. */
    chatChanged(chatId: string, seq: number, item: string): void;
    /* Ruimte stops the process of `server/`, as when a person turns the extension off; the next call starts it again. */
    stopProcess(): Promise<void>;
    tool(id: string, input: object, caller: string): Promise<string>;
    logs(): Promise<string[]>;
    /* What `emit` said, as a client hears it. */
    emitted(): Promise<{ name: string; payload?: unknown }[]>;
    /* A terminal a person opened, which shows `The screen`. */
    personTerminal: string;
    /* What was typed into a terminal, in order. */
    typed(terminal: string): Promise<string>;
    /* A variable the program of a terminal started with. */
    variable(terminal: string, name: string): Promise<string | undefined>;
    /* An agent in this terminal asks the person something, as its hook reports it. */
    waits(terminal: string): Promise<void>;
    /* The title of a terminal profile in the menu of a new terminal. Rejects for a profile the extension does not supply. */
    profile(id: string): Promise<string>;
    /* What a launch source lists in `project`, read as the machine reads it, which also has the source tell of changes. */
    launches(source: string): Promise<{ title: string; launches: Server.LaunchDescription[] }>;
    /* Why a launch source listed nothing in `project`, in its own words. */
    launchFailure(source: string): Promise<string | null>;
    /* The language servers the extension has in Settings. */
    languageServers(): Promise<Server.LanguageServer[]>;
    /* What an agent reads of a node of this type along a line. */
    nodeContext(type: string, data: Server.Json): Promise<{ text: string }[]>;
    /* How often a launch source said its list changed. */
    launchChanges(source: string): Promise<number>;
    /* Has a launch source stop telling of changes, as when the project closes. */
    unfollowLaunches(source: string): Promise<void>;
    /* What a machine source lists in `project`, read as the machine reads it. Rejects for a source the extension does not supply. */
    machines(source: string): Promise<{ title: string; candidates: Server.MachineCandidate[] }>;
    /*
     * Asks a machine source what starts a machine in one of its places, as the machine does before it holds the start
     * for a person. `stopped` is the person stopping it while the source still describes. Nothing of the answer runs.
     */
    machineStart(
        source: string,
        candidate: string,
        stopped: boolean
    ): Promise<{ start: Server.MachineStart | null; reports: string[]; failure: string | null }>;
    /*
     * Hands a notification channel a notification about `node-1` of `project`, as the machine does once it decided one
     * goes out. Answers the channel's title and whether it delivered. Rejects for a channel the extension does not supply.
     */
    notify(channel: string, body: string, reason: Server.Notification['reason']): Promise<{ title: string; delivered: boolean }>;
    /* What `server/` offers after `#` and `/` in a chat of `project`, as the machine lists it for a client. */
    composer(): Promise<{ references: { reference: string; title: string; id: string; name: string }[]; commands: { name: string; description: string }[] }>;
    /* The text a pick of a thing puts in the prompt. Rejects for a reference the extension does not supply, and for a read that fails. */
    pick(reference: string, item: { id: string; name: string }): Promise<string>;
    /* The text a slash command puts in the prompt. Rejects for a command the extension does not supply, and for a run that fails. */
    slash(name: string, args: string): Promise<string>;
    /* A UI source as the machine tells an agent of it. Rejects for a source the extension does not supply. */
    uiSource(id: string): Promise<{ name: string; description: string; parameters?: object }>;
    /* What a UI source answers a block of a chat in `project`, or the reason the block gets nothing. */
    readUi(id: string, args: Record<string, Server.Json>): Promise<{ value: unknown } | { failure: string }>;
    /*
     * An agent as the machine offers it among its providers: the kind it goes by, its name, the program a chat with it
     * starts with the variables on top of the person's own, and the models a picker lists first. Nothing is started.
     * Rejects for an agent the extension does not supply.
     */
    agent(id: string): Promise<{ kind: string; name: string; command: string[]; env: Record<string, string>; models: { id: string; name: string }[] }>;
    /* A launch of `project` changed what it does, as the machine's runner says it. */
    launchIs(launch: string, state: 'running' | 'exited', exitCode: number | null): void;
    /* A client opened `project`, or the last one closed it. */
    projectIs(open: boolean): void;
    /* What the problem sources hold of `project` now: per source and file, the message of each problem. */
    problems(): Promise<{ source: string; path: string; messages: string[] }[]>;
    /* The notifications that went out to the clients, each with the view, node or panel a click opens, or null for the project alone. */
    notified(): Promise<{ title: string; body: string; opens: string | null }[]>;
    /* How many runs of `agents.stream` the machine was told to stop before their CLI was done. */
    streamsStopped(): Promise<number>;
    /* Writes a text file of `project`, by its path in the folder, as a person saving it would. */
    writeFile(path: string, text: string): Promise<void>;
}

/* What a scenario puts in the manifest beside its permissions, and where the extension came from: a dev link unless it says installed. */
export interface WorldManifest {
    provides?: Record<string, string[]>;
    proposed?: string[];
    /* The version of the extension API it asks for, over the one of this Ruimte. */
    api?: string;
    provenance?: 'installed';
    /* The language a person reads the titles and the failures of `call` in. English by default. */
    language?: string;
    /* What the machine answers an action it runs for the extension, in the shape the API promises. */
    actions?: ActionAnswers;
    /* Told of each write to the repository, with what the call named first. */
    changed?(call: string, what: unknown): void;
}

export type OpenServerWorld = (permissions: Record<string, string>, manifest?: WorldManifest) => Promise<ServerWorld>;

/* What the CLI of a world writes for `agents.stream`: two pieces, or after the first one a failure for `Break` and nothing until it is stopped for `Wait`. */
export async function* playedAgent(prompt: string, signal: AbortSignal, stopped: () => void): AsyncGenerator<string> {
    const { promise, resolve } = Promise.withResolvers<void>();

    signal.addEventListener(
        'abort',
        () => {
            stopped();
            resolve();
        },
        { once: true }
    );

    yield 'First';

    if (prompt === 'Break') {
        throw new Error('Broke');
    }

    if (prompt === 'Wait') {
        await promise;

        return;
    }

    yield 'Second';
}

/* A world of `server/` as the scenarios both sides share take it (`project.ts`): each call goes through the probe's own process. */
export function serverProjectWorld(open: OpenServerWorld): OpenProjectWorld {
    return async (permissions, { files = {}, ...seed } = {}) => {
        const world = await open(permissions, seed);

        for (const [path, text] of Object.entries(files)) {
            await world.writeFile(path, text);
        }

        return {
            api: extensionProjectCalls(async (call, args) => {
                const crossed = await world.call('project', world.project, call, args.map(carried));

                if (!crossed.ok) {
                    throw new Error(crossed.error.message);
                }

                const { answer, thrown, message } = crossed.value as { answer?: unknown; thrown?: string; message?: string };

                if (thrown !== undefined) {
                    throw Object.assign(new Error(message), { name: thrown });
                }

                return uncarried(answer);
            }) as unknown as Server.ProjectApi,
            side: 'server',
            name: ID,
            canvas: { id: 'probe-view' },
            events: Object.keys(EXTENSION_PROJECT_EVENTS) as ExtensionProjectEvent[],
            follow: async (names) => {
                await world.call('follows', names);
            },
            tell: async (name, payload) => world.fire(name, payload),
            heard: async () => {
                const heard = await world.call('followed');

                return heard.ok ? (heard.value as { name: string; payload: object }[]) : [];
            }
        };
    };
}

const SENDS = { 'chats.send': 'Says hello' };
const TERMINALS = { 'terminals.control': 'Opens and types', 'terminalProfiles.provide': 'Adds a shell' };
// The parts a person's own extension may use come from one a person installed, where a proposed part would not load.
const PROFILE: WorldManifest = { provides: { terminalProfiles: ['probe-shell'] }, provenance: 'installed' };
const PROVIDES = { 'launchSources.provide': 'Lists launches', 'problemSources.provide': 'Reports problems' };
const SOURCES: WorldManifest = {
    provides: { launchSources: ['probe-launches'], problemSources: ['probe-problems'] },
    provenance: 'installed'
};
const MACHINES = { 'machineSources.provide': 'Lists machines' };
const MACHINE_SOURCES: WorldManifest = { provides: { machineSources: ['probe-machines'] } };
const NOTIFIES = { 'notificationChannels.provide': 'Tells you elsewhere' };
const CHANNELS: WorldManifest = { provides: { notificationChannels: ['probe-channel'] }, provenance: 'installed' };
const SHOWS = { 'uiSources.provide': 'Gives a chat rows to draw' };
const UI_SOURCES: WorldManifest = { provides: { uiSources: ['probe-rows', 'probe-vague'] }, proposed: ['uiSources'] };
const COMPOSES = { 'references.provide': 'Offers things in a chat', 'slashCommands.provide': 'Offers commands in a chat' };
const COMPOSER: WorldManifest = { provides: { references: ['probe-things'], slashCommands: ['probe-echo'] } };
const AGENTS = { 'agentProviders.provide': 'Offers an agent' };
const AGENT_PROVIDERS: WorldManifest = { provides: { agentProviders: ['probe-agent'] }, proposed: ['agentProviders'] };
const NOT_FINAL =
    'This extension uses a part of Ruimte that is not final yet (uiSources). It works while its author develops it, and an installed extension cannot use it.';

function denied(permission: string): Server.Result<unknown> {
    return {
        ok: true,
        value: { ok: false, error: { code: 'permission-denied', message: `${ID} did not ask for the permission ${permission} in its manifest` } }
    };
}

function refusedWith(message: string): Server.Result<unknown> {
    return { ok: true, value: { ok: false, error: { code: 'refused', message } } };
}

function terminalOf(opened: Server.Result<unknown>): string {
    const answer = opened.ok ? (opened.value as Server.Result<Server.NodeRef>) : opened;

    if (!answer.ok) {
        throw new Error(answer.error.message);
    }

    return answer.value.id;
}

export function serverContract(open: OpenServerWorld): void {
    describe('the server contract', () => {
        test('hears a machine event only with its permission, and says why not in the log', async () => {
            const allowed = await open({ 'chats.read': 'Hears' });
            const refused = await open({});

            expect(await allowed.call('heard')).toEqual({ ok: true, value: [] });
            expect(await refused.call('heard')).toEqual({ ok: true, value: [] });

            allowed.chatChanged('chat-1', 4, 'item-1');
            refused.chatChanged('chat-1', 4, 'item-1');

            expect(await allowed.call('heard')).toEqual({ ok: true, value: ['chat-1 4 item item-1'] });
            expect(await refused.call('heard')).toEqual({ ok: true, value: [] });
            expect(await refused.logs()).toContain('chat.event needs the permission chats.read in manifest.json');
        });

        test('hears no more of an event once it stops following it', async () => {
            const world = await open({ 'chats.read': 'Hears' });

            // A first call, so `server/` runs and follows the event before it is fired.
            expect(await world.call('heard')).toEqual({ ok: true, value: [] });

            world.chatChanged('chat-1', 4, 'item-1');

            expect(await world.call('heard')).toEqual({ ok: true, value: ['chat-1 4 item item-1'] });
            expect(await world.call('deaf')).toEqual({ ok: true, value: null });

            world.chatChanged('chat-2', 1, 'item-2');

            expect(await world.call('heard')).toEqual({ ok: true, value: ['chat-1 4 item item-1'] });
        });

        test('reads a key it deleted as one it never wrote', async () => {
            const world = await open({});

            expect(await world.call('keep', 'count', 2)).toEqual({ ok: true, value: null });
            expect(await world.call('kept', 'count')).toEqual({ ok: true, value: 2 });
            expect(await world.call('forget', 'count')).toEqual({ ok: true, value: null });
            expect(await world.call('kept', 'count')).toEqual({ ok: true, value: null });
        });

        test("reads what a person chose in a project's settings, also as an extension a person installed", async () => {
            const world = await open({}, { provenance: 'installed' });

            expect(await world.call('chosen', world.project, 'service')).toEqual({ ok: true, value: null });

            await world.call('followsKey', 'projectSettings', 'service', world.project);
            await world.chooses('service', 'db', world.project);
            await world.chooses('service', 'cache', 'another-project');

            expect(await world.call('chosen', world.project, 'service')).toEqual({ ok: true, value: 'db' });
            expect(await world.call('chosen', 'another-project', 'service')).toEqual({ ok: true, value: 'cache' });
            expect(await world.call('followedKeys')).toEqual({ ok: true, value: ['projectSettings service'] });
        });

        test('reads and follows what a person chose for this machine, apart from what the extension stores under the same key', async () => {
            const world = await open({});

            expect(await world.call('setting', 'at')).toEqual({ ok: true, value: null });

            await world.call('followsKey', 'settings', 'at', world.project);
            await world.call('keep', 'at', 1);
            await world.chooses('at', '17:30');
            await world.chooses('hours', 8);

            expect([await world.call('setting', 'at'), await world.call('setting', 'hours')]).toEqual([
                { ok: true, value: '17:30' },
                { ok: true, value: 8 }
            ]);
            expect(await world.call('kept', 'at')).toEqual({ ok: true, value: 1 });
            expect(await world.call('followedKeys')).toEqual({ ok: true, value: ['settings at'] });

            await world.call('followsNoKey');
            await world.chooses('at', '09:00');

            expect(await world.call('followedKeys')).toEqual({ ok: true, value: ['settings at'] });
        });

        test('lists its own keys and hears one change until it stops, and no key of a project or a setting among them', async () => {
            const world = await open({});

            await world.call('followsKey', 'storage', 'count', world.project);
            await world.call('keep', 'count', 1);
            await world.call('keep', 'other', 2);
            await world.chooses('at', '17:30');
            await world.chooses('service', 'db', world.project);
            await world.call('forget', 'count');

            expect(await world.call('keys')).toEqual({ ok: true, value: ['loads', 'other'] });
            expect(await world.call('followedKeys')).toEqual({ ok: true, value: ['storage count', 'storage count'] });

            await world.call('followsNoKey');
            await world.call('keep', 'count', 3);

            expect(await world.call('followedKeys')).toEqual({ ok: true, value: ['storage count', 'storage count'] });
        });

        test('logs a listener that throws or refuses, tells the others and stays up', async () => {
            const world = await open({ 'launches.read': 'Reads' });

            await world.call('breaksListeners');
            world.launchIs('launch-1', 'exited', 1);
            await world.call('keep', 'broken', 1);

            expect(await world.call('heard')).toEqual({ ok: true, value: ['launch-1 heard', 'broken heard'] });
            // One that ended would have loaded a second time by now.
            expect(await world.call('loads')).toEqual({ ok: true, value: [1, 1] });

            const logs = (await world.logs()).join('\n');

            expect(logs).toContain('A listener of launch.status failed:');
            expect(logs).toContain('A listener of storage.machine.watch failed:');
        });

        test('names the limit of a value and of a key, and keeps nothing past either', async () => {
            const world = await open({});

            expect(await world.call('keepsPastTheBound', 'large', EXTENSION_VALUE_MAX_BYTES)).toEqual({
                ok: true,
                value: { ok: false, error: { code: 'limit', message: 'The value of one key is at most 4 MB as JSON' } }
            });
            expect(await world.call('keepsUnder', 'x'.repeat(EXTENSION_KEY_MAX + 1))).toMatchObject({
                value: `TypeError: storage.machine.set: the key is at most ${EXTENSION_KEY_MAX} characters`
            });
            expect(await world.call('keepsUnder', 'project:one')).toMatchObject({
                value: expect.stringMatching(/^TypeError: storage\.machine\.set: a key starts/)
            });
            expect(await world.call('keys')).toEqual({ ok: true, value: ['loads'] });
        });

        test('knows which project called by the word of the machine, also after an await, and none with nothing in front', async () => {
            const world = await open({});
            const other = { id: 'project-other', name: 'Other', folder: '/work/other' };

            expect(await world.call('whoCalls')).toMatchObject({ ok: true, value: [{ id: world.project }, { id: world.project }] });

            // Two calls at once, which one variable for the whole process would mix up.
            world.from(other);

            const fromOther = world.call('whoCalls');

            world.from(null);

            expect(await Promise.all([fromOther, world.call('whoCalls')])).toEqual([
                { ok: true, value: [other, other] },
                { ok: true, value: [null, null] }
            ]);
        });

        test('answers a failure of a method with the code and the words it threw, in the language a person reads', async () => {
            const english = await open({});
            const dutch = await open({}, { language: 'nl' });

            expect(await english.call('refuses', 'conflict')).toEqual({ ok: false, error: { code: 'conflict', message: '3 probes are done' } });
            expect(await dutch.call('refuses', 'conflict')).toEqual({ ok: false, error: { code: 'conflict', message: '3 proeven zijn klaar' } });
            expect(await english.call('breaks')).toEqual({ ok: false, error: { code: 'failed', message: 'It broke' } });
            expect(await english.call('passesOn', english.project)).toEqual({
                ok: false,
                error: { code: 'permission-denied', message: `${ID} did not ask for the permission agents.run in its manifest` }
            });
        });

        test('reads no key it never wrote, also one every object has', async () => {
            const world = await open({});

            expect(await world.call('kept', 'constructor')).toEqual({ ok: true, value: null });
            expect(await world.call('kept', '__proto__')).toEqual({ ok: true, value: null });
            expect(await world.call('kept', 'toString')).toEqual({ ok: true, value: null });
        });

        test('goes on after its own code prints, also what reads as a message, and keeps what its module stored after an await', async () => {
            const world = await open({});

            expect(await world.call('prints')).toEqual({ ok: true, value: 'printed' });
            expect(await world.call('loads')).toEqual({ ok: true, value: [1, 1] });
        });

        test('answers an agent through its tool with tools.provide, and throws for one without it', async () => {
            const offered = await open({ 'tools.provide': 'Offers' });
            const hidden = await open({});

            expect(await offered.tool('echo', { text: 'Hi' }, 'chat-9')).toBe(`Hi, for chat-9 in ${offered.project}`);
            expect(await offered.call('toolRefused')).toEqual({ ok: true, value: null });
            expect(await hidden.call('toolRefused')).toEqual({ ok: true, value: 'defineAgentTool needs the permission tools.provide in manifest.json' });
            await expect(hidden.tool('echo', { text: 'Hi' }, 'chat-9')).rejects.toThrow(`No tool ${ID}/echo. tool_list says what there is`);
        });

        test('sends a notification about a view, a node or a panel or the project alone, ten an hour whatever its process does', async () => {
            const world = await open({ 'notifications.send': 'Tells' });
            const refused = await open({});
            const send = (title: string, ...opens: [(string | { panel: string })?]) => world.call('notifies', world.project, title, ...opens);
            const code = async (answer: ReturnType<typeof send>) => ((await answer) as { value: { error: { code: string } } }).value.error.code;

            expect(await send('View', 'probe-view')).toMatchObject({ value: { ok: true } });
            expect(await send('Node', 'chat-1')).toMatchObject({ value: { ok: true } });
            expect(await send('Panel', { panel: 'probe' })).toMatchObject({ value: { ok: true } });
            expect(await send('Project')).toMatchObject({ value: { ok: true } });
            // A refused one does not count.
            expect(await code(send('Nowhere', 'gone'))).toBe('not-found');

            for (let sent = 4; sent < 10; sent++) {
                expect(await send(`More ${sent}`, 'chat-1')).toMatchObject({ value: { ok: true } });
            }

            await world.stopProcess();

            expect(await code(send('Too many', 'chat-1'))).toBe('limit');
            expect((await world.notified()).slice(0, 4)).toEqual([
                { title: 'View', body: 'Look at it', opens: 'probe-view' },
                { title: 'Node', body: 'Look at it', opens: 'chat-1' },
                { title: 'Panel', body: 'Look at it', opens: 'probe' },
                { title: 'Project', body: 'Look at it', opens: null }
            ]);
            expect(await world.notified()).toHaveLength(10);
            expect(await refused.call('notifies', refused.project, 'View', 'probe-view')).toEqual(denied('notifications.send'));
        });

        test('reads the answer of an agent in pieces, ends with why it failed, and stops the CLI once nobody reads on', async () => {
            const world = await open({ 'agents.run': 'Asks' });
            const refused = await open({});
            const read = (prompt: string, options = {}) => world.call('streams', world.project, prompt, options);

            expect(await read('Hi')).toEqual({ ok: true, value: ['First', 'Second'] });
            expect(await read('Break')).toEqual({ ok: true, value: ['First', 'failed: Broke'] });
            expect(await world.streamsStopped()).toBe(0);
            expect(await read('Wait', { take: 1 })).toEqual({ ok: true, value: ['First'] });
            expect(await world.streamsStopped()).toBe(1);
            expect(await read('Wait', { abortAfter: 1 })).toEqual({ ok: true, value: ['First', 'cancelled: The call was stopped'] });
            expect(await world.streamsStopped()).toBe(2);
            expect(await refused.call('streams', refused.project, 'Hi')).toEqual({
                ok: true,
                value: [`permission-denied: ${ID} did not ask for the permission agents.run in its manifest`]
            });
        });

        test('answers a call that answers nothing with value undefined', async () => {
            const world = await open({ 'chats.control': 'Compacts' });

            expect(await world.call('compacts', world.project, 'chat-1')).toEqual({
                ok: true,
                value: { ok: true, keys: ['ok', 'value'], value: 'undefined' }
            });
        });

        test('sends a chat at most 20 messages an hour, each with the turn it starts', async () => {
            const world = await open(SENDS);
            const sent: Server.Result<unknown>[] = [];

            for (let send = 0; send < 21; send++) {
                sent.push(await world.call('send', world.project, 'chat-1'));
            }

            expect(sent.slice(0, 20)).toEqual(Array.from({ length: 20 }, () => ({ ok: true, value: { ok: true, value: HOLDS.sent } })));
            expect(sent[20]).toEqual({
                ok: true,
                value: { ok: false, error: { code: 'limit', message: `${ID} sent chat-1 20 messages this hour and has to wait` } }
            });
        });

        test('sends nothing to a chat the project does not have', async () => {
            const world = await open(SENDS);

            expect(await world.call('send', world.project, 'chat-gone')).toEqual({
                ok: true,
                value: { ok: false, error: { code: 'not-found', message: 'No chat chat-gone in this project' } }
            });
        });

        test('refuses what the manifest does not ask for, in the words of the machine', async () => {
            const world = await open({});

            expect(await world.call('send', world.project, 'chat-1')).toEqual({
                ok: true,
                value: { ok: false, error: { code: 'permission-denied', message: `${ID} did not ask for the permission chats.send in its manifest` } }
            });
        });

        test('asks an agent and lists the chats, each only with its permission', async () => {
            const allowed = await open({ 'agents.run': 'Asks', 'chats.read': 'Lists' });
            const withStatus = await open({ 'chats.read': 'Lists', 'agents.status': 'Shows' });
            const refused = await open({});

            expect(await allowed.call('asks', allowed.project, 'Hi')).toEqual({ ok: true, value: { ok: true, value: { text: 'Answer to Hi' } } });
            expect(await allowed.call('listsChats', allowed.project)).toEqual({ ok: true, value: ['chat-1 none'] });
            expect(await withStatus.call('listsChats', withStatus.project)).toEqual({ ok: true, value: ['chat-1 idle'] });
            expect(await allowed.call('readsChat', allowed.project, 'chat-1')).toEqual({
                ok: true,
                value: { ok: true, value: { text: 'The thread', seq: 4, whole: true } }
            });
            expect(await allowed.call('readsChat', allowed.project, 'chat-1', 3)).toEqual({
                ok: true,
                value: { ok: true, value: { text: 'After 3', seq: 4, whole: false } }
            });
            expect(await refused.call('asks', refused.project, 'Hi')).toEqual(denied('agents.run'));
            expect(await refused.call('listsChats', refused.project)).toEqual(denied('chats.read'));
            expect(await refused.call('readsChat', refused.project, 'chat-1')).toEqual(denied('chats.read'));
        });

        test('runs what it set to run once Ruimte stops its process, where a last write lands and any other call is too late', async () => {
            const world = await open({ 'agents.run': 'Asks' });

            expect(await world.call('disposed')).toEqual({ ok: true, value: false });

            await world.stopProcess();

            expect(await world.call('disposed')).toEqual({ ok: true, value: true });
            expect(await world.call('kept', 'goodbye')).toEqual({ ok: true, value: 'unavailable' });
        });

        test('answers cancelled for an agent run its signal stopped, before or while it runs', async () => {
            const world = await open({ 'agents.run': 'Asks' });
            const cancelled = { ok: false, error: { code: 'cancelled', message: 'The call was stopped' } };

            expect(await world.call('asksAndLetsGo', world.project, 'Hi')).toEqual({ ok: true, value: [cancelled, cancelled] });
        });

        test('reads its own nodes of a project with no window open, and changes one only with canvas.write', async () => {
            const allowed = await open({ 'canvas.write': 'Counts on its node' });
            const probe = {
                id: 'probe-1',
                type: 'probe',
                title: 'Probe',
                data: { count: 1 },
                version: expect.any(String),
                dataVersion: 1,
                view: { id: 'probe-view' }
            };

            expect(await allowed.call('ownNodes', allowed.project)).toEqual({ ok: true, value: { ok: true, value: [probe] } });
            expect(await allowed.call('updateNode', allowed.project, 'probe-1', 2)).toEqual({ ok: true, value: { ok: true } });
            expect(await allowed.call('ownNodes', allowed.project)).toEqual({
                ok: true,
                value: { ok: true, value: [{ ...probe, title: 'Probe 2', data: { count: 2 }, dataVersion: 2 }] }
            });
            expect(await allowed.call('updateNode', allowed.project, 'other-1', 2)).toEqual({
                ok: true,
                value: { ok: false, error: { code: 'refused', message: `other-1 is no node of ${ID}, so its data is not its to write` } }
            });

            // Opened after the write, since the machine's world keeps one project for every world.
            const refused = await open({});

            expect(await refused.call('ownNodes', refused.project)).toEqual({ ok: true, value: { ok: true, value: [probe] } });
            expect(await refused.call('updateNode', refused.project, 'probe-1', 2)).toEqual(denied('canvas.write'));
        });

        test('answers limit for data past what one node holds, and changes nothing', async () => {
            const world = await open({ 'canvas.write': 'Counts on its node' });
            const before = await world.call('ownNodes', world.project);

            expect(await world.call('fillsNode', world.project, 'probe-1', EXTENSION_NODE_DATA_MAX_BYTES)).toEqual({
                ok: true,
                value: { ok: false, error: { code: 'limit', message: `The data of one node is at most ${EXTENSION_NODE_DATA_MAX_BYTES} bytes as JSON` } }
            });
            expect(await world.call('ownNodes', world.project)).toEqual(before);
        });

        test('lists the projects of the machine with projects.read, and none without it', async () => {
            const allowed = await open({ 'projects.read': 'Lists' });
            const refused = await open({});

            allowed.projectIs(true);

            expect(await allowed.call('listsProjects')).toEqual({
                ok: true,
                value: { ok: true, value: [{ id: allowed.project, name: expect.any(String), folder: expect.any(String) }] }
            });
            expect(await refused.call('listsProjects')).toEqual(denied('projects.read'));
        });

        test('keeps a secret apart from what it stores, and writes what it logs', async () => {
            const world = await open({});

            expect(await world.call('hide', 'hunter2')).toEqual({ ok: true, value: ['hunter2', null] });
            expect(await world.logs()).toContain('Kept a secret');
            // An error with nothing caught beside it: the process prints the gap where the error would stand.
            expect(await world.logs()).toContainEqual(expect.stringMatching(/^Kept it badly ?$/));
        });

        test('reads a secret it deleted as one it never kept', async () => {
            const world = await open({});

            expect(await world.call('hide', 'hunter2')).toEqual({ ok: true, value: ['hunter2', null] });
            expect(await world.call('unhide')).toEqual({ ok: true, value: null });
        });

        test('unwraps an answer to its value, and a refusal to a throw that keeps its code', async () => {
            const allowed = await open({ 'agents.run': 'Asks' });
            const refused = await open({});

            expect(await allowed.call('unwraps', allowed.project, 'Hi')).toEqual({ ok: true, value: 'Answer to Hi' });
            expect(await refused.call('unwraps', refused.project, 'Hi')).toEqual({
                ok: true,
                value: { code: 'permission-denied', message: `${ID} did not ask for the permission agents.run in its manifest` }
            });
        });

        test('says an event without a payload as one a client hears with none, and one typed once', async () => {
            const world = await open({});

            expect(await world.call('finish')).toEqual({ ok: true, value: null });
            expect(await world.emitted()).toStrictEqual([{ name: 'done' }, { name: 'counted', payload: { count: 1 } }]);
        });

        test('throws for a key a define or an event filter does not have', async () => {
            const world = await open({});

            expect(await world.call('misspells')).toEqual({
                ok: true,
                value: [
                    'defineAgentTool typo has no option "parameter", did you mean "parameters"?',
                    'schedule has no option "evry", did you mean "every"?',
                    'onEvent has no option "projects", did you mean "project"?'
                ]
            });
        });

        test('starts a chat a person sees with agents.start, and none without it', async () => {
            const allowed = await open({ 'agents.start': 'Starts a chat' });
            const refused = await open({});

            expect(await allowed.call('startsChat', allowed.project)).toEqual({
                ok: true,
                value: { ok: true, value: { id: expect.any(String), worktree: null } }
            });
            expect(await refused.call('startsChat', refused.project)).toEqual({
                ok: true,
                value: { ok: false, error: { code: 'permission-denied', message: `${ID} did not ask for the permission agents.start in its manifest` } }
            });
        });

        test('opens a terminal with its profile, and types only into a terminal it opened itself', async () => {
            const world = await open(TERMINALS, PROFILE);
            const opened = await world.call('opensShell', world.project);

            expect(opened).toEqual({ ok: true, value: { ok: true, value: { id: expect.any(String) } } });

            const shell = terminalOf(opened);
            const plain = terminalOf(await world.call('opensPlain', world.project));

            expect(await world.variable(shell, 'PROBE_PROJECT')).toBe(world.project);
            expect(await world.variable(plain, 'PROBE_PROJECT')).toBeUndefined();
            expect(await world.call('types', world.project, shell, 'ls\n')).toEqual({
                ok: true,
                value: { ok: true, keys: ['ok', 'value'], value: 'undefined' }
            });
            expect(await world.call('types', world.project, plain, 'pwd\n')).toMatchObject({ ok: true, value: { ok: true } });
            expect([await world.typed(shell), await world.typed(plain)]).toEqual(['ls\n', 'pwd\n']);
            expect(await world.call('types', world.project, world.personTerminal, 'ls\n')).toEqual(
                refusedWith(`${ID} did not open the terminal ${world.personTerminal}, so it cannot type into it`)
            );
            expect(await world.call('types', world.project, 'nowhere', 'ls\n')).toEqual(
                refusedWith(`${ID} did not open the terminal nowhere, so it cannot type into it`)
            );
            expect(await world.typed(world.personTerminal)).toBe('');
        });

        test('types into its own terminal no more while an agent there waits for the person', async () => {
            const world = await open(TERMINALS, PROFILE);
            const shell = terminalOf(await world.call('opensPlain', world.project));

            await world.waits(shell);

            expect(await world.call('types', world.project, shell, 'y\n')).toEqual(
                refusedWith(`An agent in the terminal ${shell} waits for the person, so nothing is typed into it`)
            );
            expect(await world.typed(shell)).toBe('');
        });

        test('stops a terminal it opened itself, once, and none a person opened', async () => {
            const world = await open(TERMINALS, PROFILE);
            const shell = terminalOf(await world.call('opensPlain', world.project));

            expect(await world.call('stopsTerminal', world.project, shell)).toEqual({ ok: true, value: { ok: true, value: true } });
            expect(await world.call('stopsTerminal', world.project, shell)).toEqual({ ok: true, value: { ok: true, value: false } });
            expect(await world.call('stopsTerminal', world.project, world.personTerminal)).toEqual(
                refusedWith(`${ID} did not open the terminal ${world.personTerminal}, so it cannot stop it`)
            );
        });

        test('opens, types into and reads a terminal each only with its permission', async () => {
            const allowed = await open({ 'terminals.read': 'Reads' });
            const refused = await open({});

            expect(await allowed.call('reads', allowed.project, allowed.personTerminal)).toEqual({ ok: true, value: { ok: true, value: 'The screen' } });
            expect(await refused.call('reads', refused.project, refused.personTerminal)).toEqual(denied('terminals.read'));
            expect(await refused.call('opensPlain', refused.project)).toEqual(denied('terminals.control'));
            expect(await refused.call('types', refused.project, refused.personTerminal, 'ls\n')).toEqual(denied('terminals.control'));
            expect(await refused.call('stopsTerminal', refused.project, refused.personTerminal)).toEqual(denied('terminals.control'));
        });

        test('defines a terminal profile only when its manifest asks for it and lists it', async () => {
            const allowed = await open(TERMINALS, PROFILE);
            const unasked = await open({});
            const unlisted = await open(TERMINALS, { provides: { terminalProfiles: ['another'] } });

            expect(await allowed.call('profileRefused')).toEqual({ ok: true, value: null });
            expect(await unasked.call('profileRefused')).toEqual({
                ok: true,
                value: `${ID} did not ask for the permission terminalProfiles.provide in its manifest`
            });
            expect(await unlisted.call('profileRefused')).toEqual({
                ok: true,
                value: 'defineTerminalProfile got probe-shell, which manifest.json does not list under provides.terminalProfiles'
            });
            expect(await unlisted.call('opensShell', unlisted.project)).toEqual({
                ok: true,
                value: { ok: false, error: { code: 'not-found', message: `${ID} supplies no terminal profile probe-shell` } }
            });
        });

        test('does not load with a proposed part as an extension a person installed', async () => {
            await expect(open(SHOWS, { ...UI_SOURCES, provenance: 'installed' })).rejects.toThrow(NOT_FINAL);
            await expect(open(SHOWS, { proposed: ['uiSources'], provenance: 'installed' })).rejects.toThrow(NOT_FINAL);
        });

        test('does not load with a version of the API this Ruimte does not have', async () => {
            await expect(open({}, { api: '1.999' })).rejects.toThrow('1.999');
            await expect(open({}, { api: '99.0' })).rejects.toThrow('99.0');
        });

        test('adds a language server under its name, and changes the one it added before', async () => {
            const world = await open({ 'languageServers.provide': 'Adds a server' });
            const refused = await open({});
            const added: Server.Result<unknown> = { ok: true, value: { ok: true, keys: ['ok', 'value'], value: 'undefined' } };

            expect(await refused.call('addsLanguageServer', 'Probe', 'probe-lsp')).toEqual(denied('languageServers.provide'));
            expect(await refused.languageServers()).toEqual([]);
            expect(await world.call('addsLanguageServer', 'Probe', 'probe-lsp')).toEqual(added);
            expect(await world.call('addsLanguageServer', 'Other', 'other-lsp')).toEqual(added);
            expect(await world.call('addsLanguageServer', 'Probe', 'probe-lsp-2')).toEqual(added);
            expect((await world.languageServers()).map(({ name, command }) => `${name} ${command}`)).toEqual(['Probe probe-lsp-2', 'Other other-lsp']);
        });

        test('tells an agent what a node of its own holds, and nothing of a node it says nothing about', async () => {
            const world = await open({});

            expect(await world.nodeContext('probe', { count: 3 })).toEqual([
                { text: 'The probe counts 3' },
                { text: `Probe is probe-1 in probe-view of ${world.project}` }
            ]);
            expect(await world.nodeContext('other', { count: 3 })).toEqual([]);
        });

        test('sets a task on a clock of its own only with clock, and at least 10 seconds apart', async () => {
            const world = await open({ clock: 'Checks now and then' });
            const refused = await open({});

            expect(await refused.call('schedules', '1h')).toEqual({ ok: true, value: 'schedule needs the permission clock in manifest.json' });
            expect(await world.call('schedules', '1h')).toEqual({ ok: true, value: null });
            expect(await world.call('schedules', '1s')).toMatchObject({ ok: true, value: expect.stringContaining('10') });
        });

        test('takes an installed extension whose manifest still names parts under proposed that are final by now', async () => {
            const world = await open(
                { ...TERMINALS, ...PROVIDES, ...NOTIFIES },
                {
                    provides: { ...PROFILE.provides, ...SOURCES.provides, ...CHANNELS.provides },
                    proposed: ['terminalProfiles', 'launchSources', 'notificationChannels', 'languages', 'editorDecorations'],
                    provenance: 'installed'
                }
            );

            expect(await world.call('profileRefused')).toEqual({ ok: true, value: null });
            expect(await world.call('sourcesRefused')).toEqual({ ok: true, value: { launches: null, problems: null } });
            expect(await world.call('channelRefused')).toEqual({ ok: true, value: null });
        });

        test('shows what it calls a thing in the language a person reads, and in English for a language it has no words in', async () => {
            const permissions = { ...TERMINALS, ...PROVIDES, ...MACHINES, ...COMPOSES, ...NOTIFIES, 'notifications.send': 'Tells' };
            const provides = {
                ...PROFILE.provides,
                ...SOURCES.provides,
                ...MACHINE_SOURCES.provides,
                ...COMPOSER.provides,
                ...CHANNELS.provides
            };
            const titlesIn = async (language: string): Promise<string[]> => {
                const world = await open(permissions, { provides, provenance: 'installed', language });
                const { references, commands } = await world.composer();

                await world.call('notifies', world.project, { t: 'notice', values: { count: 3 } }, 'probe-view');
                await world.call('notifies', world.project, { t: 'onlyEnglish' }, 'probe-view');

                return [
                    await world.profile('probe-shell'),
                    (await world.launches('probe-launches')).title,
                    (await world.machines('probe-machines')).title,
                    (await world.notify('probe-channel', 'Hello', 'done')).title,
                    ...references.map((reference) => reference.title),
                    ...commands.map((command) => command.description),
                    ...(await world.notified()).map((notification) => notification.title)
                ];
            };
            const english = [
                'Probe shell',
                'Probe launches',
                'Probe machines',
                'Probe channel',
                'Probe things',
                'Says back what you typed',
                '3 probes are done',
                'Said in English'
            ];

            expect(await titlesIn('nl')).toEqual([
                'Proefshell',
                'Proefstarts',
                'Proefmachines',
                'Proefkanaal',
                'Proefdingen',
                'Zegt terug wat je typte',
                '3 proeven zijn klaar',
                'Said in English'
            ]);
            expect(await titlesIn('fr')).toEqual(english);
        });

        test('lists its launches for the machine to start, and tells when they change until it is asked to stop', async () => {
            const world = await open(PROVIDES, SOURCES);

            expect(await world.launches('probe-launches')).toEqual({
                title: 'Probe launches',
                launches: [
                    { id: 'serve', name: 'Serve', kind: 'service', spawn: { command: 'sh', args: ['-c', 'serve'] }, fingerprint: 'revision-1', port: 4000 }
                ]
            });
            expect(await world.logs()).toContainEqual(expect.stringMatching(/^probe-launches listed a launch that is none: id /));
            expect(await world.call('bump')).toEqual({ ok: true, value: null });
            expect(await world.launchChanges('probe-launches')).toBe(1);
            expect((await world.launches('probe-launches')).launches[0]?.fingerprint).toBe('revision-2');

            await world.unfollowLaunches('probe-launches');
            await world.call('bump');

            expect(await world.launchChanges('probe-launches')).toBe(1);
        });

        test('hears why a launch source listed nothing in the words of that source, and lists again once it can', async () => {
            const world = await open(PROVIDES, SOURCES);

            await world.call('breaksLaunches', true);

            expect(await world.launchFailure('probe-launches')).toBe('The probe cannot list its launches');

            await world.call('breaksLaunches', false);

            expect((await world.launches('probe-launches')).launches).toHaveLength(1);
        });

        test('defines a launch source and a problem source only when its manifest asks for each and lists it', async () => {
            const allowed = await open(PROVIDES, SOURCES);
            const unasked = await open({});
            const unlisted = await open(PROVIDES, { provides: { launchSources: ['another'], problemSources: ['another'] } });

            expect(await allowed.call('sourcesRefused')).toEqual({ ok: true, value: { launches: null, problems: null } });
            expect(await unasked.call('sourcesRefused')).toEqual({
                ok: true,
                value: {
                    launches: `${ID} did not ask for the permission launchSources.provide in its manifest`,
                    problems: `${ID} did not ask for the permission problemSources.provide in its manifest`
                }
            });
            expect(await unlisted.call('sourcesRefused')).toEqual({
                ok: true,
                value: {
                    launches: 'defineLaunchSource got probe-launches, which manifest.json does not list under provides.launchSources',
                    problems: 'defineProblemSource got probe-problems, which manifest.json does not list under provides.problemSources'
                }
            });
            expect(await unlisted.call('reports', unlisted.project, 'probe-problems', [])).toEqual({
                ok: true,
                value: { ok: false, error: { code: 'not-found', message: `${ID} supplies no problem source probe-problems` } }
            });
        });

        test('lists the places of a machine source, and describes a start for the machine to run until the person stops it', async () => {
            const world = await open(MACHINES, MACHINE_SOURCES);

            expect(await world.machines('probe-machines')).toEqual({
                title: 'Probe machines',
                candidates: [
                    { id: 'box', title: 'Box', place: 'A box on this computer', running: false },
                    { id: 'slow', title: 'Slow', place: 'A box that takes its time', running: false },
                    { id: 'broken', title: 'Broken', place: 'A box with nothing to run', running: true }
                ]
            });
            expect(await world.logs()).toContainEqual(expect.stringMatching(/^probe-machines listed a place that is none: id /));
            // A description only: the source is handed no way to run it, and no key, token or connection of the machine it starts.
            expect(await world.machineStart('probe-machines', 'box', false)).toEqual({
                start: {
                    steps: [{ title: 'Start the box', spawn: { command: 'sh', args: ['-c', 'box up'] } }],
                    inside: { command: 'box', args: ['exec', 'box'] },
                    fingerprint: 'revision-1'
                },
                reports: ['Describing box'],
                failure: null
            });
            expect(await world.machineStart('probe-machines', 'slow', true)).toMatchObject({ start: null, failure: 'Stopped by the person' });
            expect((await world.machineStart('probe-machines', 'broken', false)).failure).toStartWith('described a start that is none: steps ');
        });

        test('describes an agent for the machine to offer among its providers, with the program a chat starts and the models it names', async () => {
            const world = await open(AGENTS, AGENT_PROVIDERS);

            expect(await world.call('agentProviderRefused')).toEqual({ ok: true, value: null });
            expect(await world.agent('probe-agent')).toEqual({
                kind: 'x-poc-contract-probe-agent',
                name: 'Probe agent',
                command: ['probe-agent', 'acp'],
                env: { PROBE_MODE: 'chat' },
                models: [
                    { id: 'probe-small', name: 'Small' },
                    { id: 'probe-large', name: 'Large' }
                ]
            });
        });

        test('defines an agent provider only when its manifest asks for it, names it as proposed and lists it', async () => {
            const unasked = await open({});
            const unnamed = await open(AGENTS);
            const unlisted = await open(AGENTS, { provides: { agentProviders: ['another'] }, proposed: ['agentProviders'] });

            expect(await unasked.call('agentProviderRefused')).toEqual({
                ok: true,
                value: `${ID} did not ask for the permission agentProviders.provide in its manifest`
            });
            expect(await unnamed.call('agentProviderRefused')).toEqual({
                ok: true,
                value: 'defineAgentProvider is still proposed; name agentProviders under proposed in manifest.json'
            });
            expect(await unlisted.call('agentProviderRefused')).toEqual({
                ok: true,
                value: 'defineAgentProvider got probe-agent, which manifest.json does not list under provides.agentProviders'
            });
            await expect(unlisted.agent('probe-agent')).rejects.toThrow();
            await expect(open(AGENTS, { ...AGENT_PROVIDERS, provenance: 'installed' })).rejects.toThrow(
                'This extension uses a part of Ruimte that is not final yet (agentProviders).'
            );
        });

        test('defines a machine source only when its manifest asks for it and lists it, also once installed', async () => {
            const allowed = await open(MACHINES, MACHINE_SOURCES);
            const unasked = await open({});
            const unlisted = await open(MACHINES, { provides: { machineSources: ['another'] } });
            const installed = await open(MACHINES, { ...MACHINE_SOURCES, provenance: 'installed' });

            expect(await allowed.call('machineSourceRefused')).toEqual({ ok: true, value: null });
            expect(await installed.call('machineSourceRefused')).toEqual({ ok: true, value: null });
            expect((await installed.machines('probe-machines')).title).toBe('Probe machines');
            expect(await unasked.call('machineSourceRefused')).toEqual({
                ok: true,
                value: `${ID} did not ask for the permission machineSources.provide in its manifest`
            });
            expect(await unlisted.call('machineSourceRefused')).toEqual({
                ok: true,
                value: 'defineMachineSource got probe-machines, which manifest.json does not list under provides.machineSources'
            });
            await expect(unlisted.machines('probe-machines')).rejects.toThrow();
        });

        test('tells a machine source where Ruimte for Linux comes from, only with machineSources.provide', async () => {
            const allowed = await open(MACHINES, MACHINE_SOURCES);
            const unasked = await open({});

            expect(await allowed.call('linuxRuntime', 'x64')).toEqual({
                ok: true,
                value: {
                    ok: true,
                    value: {
                        version: '1.0.0',
                        folder: '/runtimes/linux-x64',
                        step: { title: 'Get Ruimte for Linux', spawn: { command: 'ruimte', args: ['linux-runtime', 'x64'] } }
                    }
                }
            });
            expect(await allowed.call('linuxRuntime')).toMatchObject({ ok: true, value: { ok: true, value: { folder: '/runtimes/linux-arm64' } } });
            expect(await unasked.call('linuxRuntime', 'x64')).toEqual(denied('machineSources.provide'));
        });

        test('offers a reference and a slash command of server/ in a chat, and puts what each answers in the prompt', async () => {
            const world = await open(COMPOSES, COMPOSER);

            expect(await world.composer()).toEqual({
                references: [{ reference: 'probe-things', title: 'Probe things', id: 'one', name: 'Thing one' }],
                commands: [{ name: 'probe-echo', description: 'Says back what you typed' }]
            });
            expect(await world.logs()).toContainEqual(expect.stringMatching(/^probe-things listed a thing that is none: id /));
            expect(await world.pick('probe-things', { id: 'one', name: 'Thing one' })).toBe(`Thing one of ${world.project}`);
            expect(await world.slash('probe-echo', 'hello')).toBe(`You said hello in ${world.project}`);
            await expect(world.pick('probe-things', { id: 'gone', name: 'Gone' })).rejects.toThrow('The probe has no thing gone');
            await expect(world.slash('probe-echo', 'large')).rejects.toThrow('answered more than 100000 characters');
        });

        test('defines a reference and a slash command only when its manifest asks for them and lists them, also as an extension a person installed', async () => {
            const allowed = await open(COMPOSES, { ...COMPOSER, provenance: 'installed' });
            const unasked = await open({});
            const unlisted = await open(COMPOSES, { provides: { references: ['another'], slashCommands: ['another'] } });

            expect(await allowed.call('composerRefused')).toEqual({ ok: true, value: { reference: null, command: null } });
            expect(await allowed.composer()).toEqual({
                references: [{ reference: 'probe-things', title: 'Probe things', id: 'one', name: 'Thing one' }],
                commands: [{ name: 'probe-echo', description: 'Says back what you typed' }]
            });
            expect(await unasked.call('composerRefused')).toEqual({
                ok: true,
                value: {
                    reference: `${ID} did not ask for the permission references.provide in its manifest`,
                    command: `${ID} did not ask for the permission slashCommands.provide in its manifest`
                }
            });
            expect(await unlisted.call('composerRefused')).toEqual({
                ok: true,
                value: {
                    reference: 'defineReference got probe-things, which manifest.json does not list under provides.references',
                    command: 'defineSlashCommand got probe-echo, which manifest.json does not list under provides.slashCommands'
                }
            });
            expect(await unlisted.composer()).toEqual({ references: [], commands: [] });
            await expect(unlisted.pick('probe-things', { id: 'one', name: 'Thing one' })).rejects.toThrow();
            await expect(unlisted.slash('probe-echo', 'hello')).rejects.toThrow();
        });

        test('answers a block with what a UI source reads for its project, and nothing for a throw or an answer that is too large', async () => {
            const world = await open(SHOWS, UI_SOURCES);

            expect(await world.uiSource('probe-rows')).toEqual({
                name: `${ID}/probe-rows`,
                description: 'Rows of the probe',
                parameters: { type: 'object', properties: { count: { type: 'number' } } }
            });
            expect(await world.readUi('probe-rows', { count: 2 })).toEqual({ value: { project: world.project, rows: [{ row: 1 }, { row: 2 }] } });
            expect(await world.readUi('probe-rows', { count: 'fail' })).toEqual({ failure: 'The probe has no rows today' });
            expect(await world.readUi('probe-rows', { count: 'large' })).toEqual({ failure: 'answered more than 32768 bytes' });
            // A source that does not say what it is reaches no agent, and its log says why.
            await expect(world.uiSource('probe-vague')).rejects.toThrow();
            expect(await world.logs()).toContainEqual('The UI source probe-vague needs a description of at most 200 characters');
        });

        test('defines a UI source only when its manifest asks for it, names it as proposed and lists it', async () => {
            const allowed = await open(SHOWS, UI_SOURCES);
            const unasked = await open({});
            const unnamed = await open(SHOWS);
            const unlisted = await open(SHOWS, { provides: { uiSources: ['another'] }, proposed: ['uiSources'] });

            expect(await allowed.call('uiSourceRefused')).toEqual({ ok: true, value: null });
            expect(await unasked.call('uiSourceRefused')).toEqual({
                ok: true,
                value: `${ID} did not ask for the permission uiSources.provide in its manifest`
            });
            expect(await unnamed.call('uiSourceRefused')).toEqual({
                ok: true,
                value: 'defineUiSource is still proposed; name uiSources under proposed in manifest.json'
            });
            expect(await unlisted.call('uiSourceRefused')).toEqual({
                ok: true,
                value: 'defineUiSource got probe-rows, which manifest.json does not list under provides.uiSources'
            });
            await expect(unlisted.uiSource('probe-rows')).rejects.toThrow();
            expect(await unlisted.readUi('probe-rows', {})).toHaveProperty('failure');
            await expect(open(SHOWS, { ...UI_SOURCES, provenance: 'installed' })).rejects.toThrow(
                'This extension uses a part of Ruimte that is not final yet (uiSources).'
            );
        });

        test('hands a notification channel what to tell a person, and keeps a channel that throws to its own log', async () => {
            const world = await open(NOTIFIES, CHANNELS);

            expect(await world.notify('probe-channel', 'The agent needs your attention.', 'needsYou')).toEqual({ title: 'Probe channel', delivered: true });
            expect(await world.notify('probe-channel', 'The turn is done.', 'done')).toEqual({ title: 'Probe channel', delivered: true });
            expect(await world.call('delivered')).toEqual({
                ok: true,
                value: [
                    { title: 'Agent', body: 'The agent needs your attention.', project: { id: world.project }, node: { id: 'node-1' }, reason: 'needsYou' },
                    { title: 'Agent', body: 'The turn is done.', project: { id: world.project }, node: { id: 'node-1' }, reason: 'done' }
                ]
            });
            // A channel that fails loses that one notification, and the next one still reaches it.
            expect(await world.notify('probe-channel', 'fail', 'limit')).toEqual({ title: 'Probe channel', delivered: false });
            expect(await world.logs()).toContainEqual(expect.stringContaining('did not deliver a notification: The channel is down'));
            expect((await world.notify('probe-channel', 'Back again.', 'limit')).delivered).toBe(true);
        });

        test('defines a notification channel only when its manifest asks for it and lists it', async () => {
            const allowed = await open(NOTIFIES, CHANNELS);
            const unasked = await open({});
            const unlisted = await open(NOTIFIES, { provides: { notificationChannels: ['another'] } });

            expect(await allowed.call('channelRefused')).toEqual({ ok: true, value: null });
            expect(await unasked.call('channelRefused')).toEqual({
                ok: true,
                value: `${ID} did not ask for the permission notificationChannels.provide in its manifest`
            });
            expect(await unlisted.call('channelRefused')).toEqual({
                ok: true,
                value: 'defineNotificationChannel got probe-channel, which manifest.json does not list under provides.notificationChannels'
            });
            await expect(unlisted.notify('probe-channel', 'Hello', 'done')).rejects.toThrow();
        });

        test('reports the problems of a source file by file, replaces what it said of a file and takes it all back', async () => {
            const world = await open(PROVIDES, SOURCES);
            const todo = { line: 2, column: 4, severity: 'warning', message: 'A TODO is left here', code: 'todo' };
            const long = { line: 9, severity: 'hint', message: 'This line is long' };

            expect(
                await world.call('reports', world.project, 'probe-problems', [
                    { path: 'src/a.ts', problems: [todo, long] },
                    { path: 'src/b.ts', problems: [long] }
                ])
            ).toEqual({ ok: true, value: { ok: true, keys: ['ok', 'value'], value: 'undefined' } });
            expect(await world.problems()).toEqual([
                { source: 'probe-problems', path: 'src/a.ts', messages: ['A TODO is left here', 'This line is long'] },
                { source: 'probe-problems', path: 'src/b.ts', messages: ['This line is long'] }
            ]);

            // Only the files a report names: `a.ts` is replaced, `b.ts` stays, and a file with nothing is cleared.
            await world.call('reports', world.project, 'probe-problems', [{ path: 'src/a.ts', problems: [long] }]);

            expect((await world.problems()).map((file) => [file.path, file.messages.length])).toEqual([
                ['src/a.ts', 1],
                ['src/b.ts', 1]
            ]);

            await world.call('reports', world.project, 'probe-problems', [{ path: 'src/b.ts', problems: [] }]);

            expect((await world.problems()).map((file) => file.path)).toEqual(['src/a.ts']);
            expect(await world.call('clears', world.project, 'probe-problems')).toMatchObject({ ok: true, value: { ok: true } });
            expect(await world.problems()).toEqual([]);
        });

        test('reports no problem without its permission, outside the project or past what the machine holds of one file', async () => {
            const world = await open(PROVIDES, SOURCES);
            const refused = await open({});
            const many = Array.from({ length: 201 }, (_, index) => ({ line: index + 1, severity: 'hint', message: 'Too much' }));

            expect(await refused.call('reports', refused.project, 'probe-problems', [])).toEqual(denied('problemSources.provide'));
            expect(await refused.call('clears', refused.project, 'probe-problems')).toEqual(denied('problemSources.provide'));
            expect(await world.call('reports', world.project, 'probe-problems', [{ path: '../elsewhere.ts', problems: [many[0]] }])).toEqual({
                ok: true,
                value: { ok: false, error: { code: 'outside-project', message: '../elsewhere.ts is outside the project folder' } }
            });
            expect(await world.call('reports', world.project, 'probe-problems', [{ path: 'src/a.ts', problems: many }])).toEqual({
                ok: true,
                value: { ok: false, error: { code: 'limit', message: 'A source reports at most 200 problems per file and 500 files at once' } }
            });
            expect(await world.problems()).toEqual([]);
        });

        test('reads and lists the files of a project, and hears a file change until it stops following it', async () => {
            const world = await open({ 'files.read': 'Reads' });

            await world.writeFile('notes/today.md', 'Hello');
            await world.writeFile('notes/sub/deep.md', 'Deep');

            expect(await world.call('readsFile', world.project, 'notes/today.md')).toEqual({ ok: true, value: { ok: true, value: 'Hello' } });
            expect(await world.call('listsFolder', world.project, 'notes')).toEqual({ ok: true, value: ['directory sub', 'file today.md'] });
            expect(await world.call('watchesFile', world.project, 'notes/today.md')).toEqual({ ok: true, value: null });

            await world.writeFile('notes/today.md', 'Hello again');
            await world.writeFile('notes/sub/deep.md', 'Deeper');

            expect(await world.call('readsFile', world.project, 'notes/today.md')).toEqual({ ok: true, value: { ok: true, value: 'Hello again' } });
            expect(await world.call('fileChanges', 'notes/today.md')).toEqual({ ok: true, value: 1 });
            expect(await world.call('unwatchesFile', 'notes/today.md')).toEqual({ ok: true, value: null });

            await world.writeFile('notes/today.md', 'Hello once more');

            expect(await world.call('fileChanges', 'notes/today.md')).toEqual({ ok: true, value: 1 });
        });

        test('hears which files changed under a folder it follows', async () => {
            const world = await open({ 'files.read': 'Reads' });

            await world.writeFile('notes/today.md', 'Hello');

            expect(await world.call('watchesFile', world.project, 'notes')).toEqual({ ok: true, value: null });

            await world.writeFile('notes/sub/deep.md', 'Deep');

            expect(await world.call('fileChangedPaths', 'notes')).toEqual({ ok: true, value: [['notes/sub/deep.md']] });
        });

        test('writes text and bytes into a project, and refuses a write over a file that changed since it was read', async () => {
            const world = await open({ 'files.read': 'Reads', 'files.write': 'Writes' });

            await world.writeFile('notes/today.md', 'Hello');

            expect(await world.call('writesBytes', world.project, 'assets/logo.png', [137, 80, 78, 71, 0, 255])).toEqual({
                ok: true,
                value: { ok: true, value: 'string' }
            });
            expect(await world.call('readsBytes', world.project, 'assets/logo.png')).toEqual({
                ok: true,
                value: { ok: true, value: [137, 80, 78, 71, 0, 255] }
            });
            expect(await world.call('writesText', world.project, 'notes/new.md', 'New')).toEqual({ ok: true, value: { ok: true, value: 'string' } });
            expect(await world.call('readsFile', world.project, 'notes/new.md')).toEqual({ ok: true, value: { ok: true, value: 'New' } });
            expect(await world.call('readsVersion', world.project, 'notes/today.md')).toEqual({ ok: true, value: { ok: true, value: 'Hello' } });
            expect(await world.call('writesOverRead', world.project, 'notes/today.md', 'Mine')).toEqual({ ok: true, value: { ok: true, value: null } });
            expect(await world.call('writesOverRead', world.project, 'notes/today.md', 'Mine again')).toEqual({ ok: true, value: { ok: true, value: null } });

            await world.writeFile('notes/today.md', 'A person wrote this');

            expect(await world.call('writesOverRead', world.project, 'notes/today.md', 'Over it')).toEqual({
                ok: true,
                value: { ok: false, error: { code: 'conflict', message: 'That file changed since it was read' } }
            });
            expect(await world.call('readsFile', world.project, 'notes/today.md')).toEqual({ ok: true, value: { ok: true, value: 'A person wrote this' } });
        });

        test('answers limit for bytes past what one write carries, and writes nothing', async () => {
            const world = await open({ 'files.read': 'Reads', 'files.write': 'Writes' });

            expect(await world.call('writesPastTheBound', world.project, 'big.bin', EXTENSION_FILE_MAX_BYTES + 1)).toEqual({
                ok: true,
                value: { ok: false, error: { code: 'limit', message: `One write carries at most ${EXTENSION_FILE_MAX_BYTES} bytes` } }
            });
            expect(await world.call('readsBytes', world.project, 'big.bin')).toMatchObject({ ok: true, value: { ok: false, error: { code: 'not-found' } } });
        });

        test('finds the files of a project by glob and end, under a folder and up to a limit', async () => {
            const world = await open({ 'files.read': 'Reads' });

            for (const path of ['src/app.ts', 'src/view.tsx', 'src/deep/util.ts', 'README.md', 'docs/guide.md']) {
                await world.writeFile(path, 'x');
            }

            expect(await world.call('findsFiles', world.project, { extensions: ['ts'] })).toEqual({
                ok: true,
                value: { ok: true, value: { paths: ['src/app.ts', 'src/deep/util.ts'], truncated: false } }
            });
            expect(await world.call('findsFiles', world.project, { globs: ['**/*.md'] })).toEqual({
                ok: true,
                value: { ok: true, value: { paths: ['README.md', 'docs/guide.md'], truncated: false } }
            });
            expect(await world.call('findsFiles', world.project, { folder: 'src', limit: 2 })).toEqual({
                ok: true,
                value: { ok: true, value: { paths: ['src/app.ts', 'src/deep/util.ts'], truncated: true } }
            });
        });

        test('writes and finds no file without its permission, and writes none outside the project or in .git or .ruimte', async () => {
            const reads = await open({ 'files.read': 'Reads' });
            const refused = await open({});
            const writes = await open({ 'files.read': 'Reads', 'files.write': 'Writes' });

            expect(await reads.call('writesText', reads.project, 'notes.md', 'Hi')).toEqual(denied('files.write'));
            expect(await reads.call('writesBytes', reads.project, 'notes.md', [1])).toEqual(denied('files.write'));
            expect(await refused.call('readsBytes', refused.project, 'notes.md')).toEqual(denied('files.read'));
            expect(await refused.call('findsFiles', refused.project, {})).toEqual(denied('files.read'));
            expect(await writes.call('writesText', writes.project, '../secret', 'Hi')).toEqual({
                ok: true,
                value: { ok: false, error: { code: 'outside-project', message: '../secret is outside the project folder' } }
            });
            expect(await writes.call('writesText', writes.project, '.git/config', 'Hi')).toMatchObject({
                ok: true,
                value: { ok: false, error: { code: 'refused' } }
            });
            expect(await writes.call('writesBytes', writes.project, '.ruimte/project.json', [1])).toMatchObject({
                ok: true,
                value: { ok: false, error: { code: 'refused' } }
            });
        });

        test('reads, lists and follows no file without files.read, none outside the project and none in .git or .ruimte', async () => {
            const allowed = await open({ 'files.read': 'Reads' });
            const refused = await open({});
            const outside: Server.Result<unknown> = {
                ok: true,
                value: { ok: false, error: { code: 'outside-project', message: '../secret is outside the project folder' } }
            };

            expect(await refused.call('readsFile', refused.project, 'notes.md')).toEqual(denied('files.read'));
            expect(await refused.call('listsFolder', refused.project, '.')).toEqual(denied('files.read'));
            expect(await refused.call('watchesFile', refused.project, 'notes.md')).toEqual(denied('files.read'));
            expect(await allowed.call('readsFile', allowed.project, '../secret')).toEqual(outside);
            expect(await allowed.call('listsFolder', allowed.project, '../secret')).toEqual(outside);
            expect(await allowed.call('watchesFile', allowed.project, '../secret')).toEqual(outside);

            for (const [call, path] of [
                ['readsFile', '.git/config'],
                ['readsBytes', '.ruimte/project.json'],
                ['listsFolder', '.git'],
                ['listsFolder', '.ruimte'],
                ['watchesFile', 'src/.git']
            ] as const) {
                expect(await allowed.call(call, allowed.project, path)).toMatchObject({ ok: true, value: { ok: false, error: { code: 'refused' } } });
            }
        });

        test('tells every listener that starts later of the projects open by then, and the ones before it nothing twice', async () => {
            const world = await open({ 'projects.read': 'Follows projects' });

            await world.call('machineHeard');
            world.projectIs(true);
            expect(await world.call('opensHeard')).toEqual({ ok: true, value: [world.project] });
            expect(await world.call('opensHeard')).toEqual({ ok: true, value: [world.project] });
            world.projectIs(false);
            expect(await world.call('opensHeard')).toEqual({ ok: true, value: [] });
            expect(await world.call('machineHeard')).toMatchObject({
                value: { heard: [{ 'project.opened': { project: { id: world.project } } }, { 'project.closed': { project: { id: world.project } } }] }
            });
        });

        test('hears a launch change and a project open and close in a shape of its own, each only with its permission', async () => {
            const allowed = await open({ 'launches.read': 'Follows launches', 'projects.read': 'Follows projects' });
            const refused = await open({});

            // A first call, so `server/` runs and follows the events before they are fired.
            await allowed.call('machineHeard');
            await refused.call('machineHeard');

            for (const world of [allowed, refused]) {
                world.projectIs(true);
                world.launchIs('web', 'running', null);
                world.launchIs('web', 'exited', 1);
                world.projectIs(false);
            }

            const project = { id: allowed.project };

            expect(await allowed.call('machineHeard')).toEqual({
                ok: true,
                value: {
                    heard: [
                        { 'project.opened': { project: { id: allowed.project, name: expect.any(String), folder: expect.any(String) } } },
                        { 'launch.status': { project, launch: { id: 'web' }, state: 'running', exitCode: null } },
                        { 'launch.status': { project, launch: { id: 'web' }, state: 'exited', exitCode: 1 } },
                        { 'project.closed': { project } }
                    ],
                    // Its filter names another project, so it hears none of this one.
                    elsewhere: []
                }
            });
            expect(await refused.call('machineHeard')).toEqual({ ok: true, value: { heard: [], elsewhere: [] } });
            expect(await refused.logs()).toEqual(
                expect.arrayContaining([
                    'launch.status needs the permission launches.read in manifest.json',
                    'project.opened needs the permission projects.read in manifest.json',
                    'project.closed needs the permission projects.read in manifest.json'
                ])
            );
        });

        test('answers not-found for a method it does not have, and for a project the machine does not know', async () => {
            const world = await open({ 'chats.read': 'Lists' });

            expect(await world.call('listsChats', 'gone')).toMatchObject({ ok: true, value: { ok: false, error: { code: 'not-found' } } });
            expect(await world.call('missing')).toEqual({ ok: false, error: { code: 'not-found', message: 'No method missing' } });
        });
    });
}
