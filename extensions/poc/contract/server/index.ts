import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    callerProject,
    defineAgentProvider,
    defineAgentTool,
    defineLaunchSource,
    defineMachineSource,
    defineNodeContext,
    defineNotificationChannel,
    defineProblemSource,
    defineReference,
    defineServer,
    defineSlashCommand,
    defineTerminalProfile,
    defineUiSource,
    emit,
    ExtensionError,
    inProject,
    languageServers,
    log,
    machine,
    onDispose,
    onEvent,
    projects,
    schedule,
    secrets,
    serverEvents,
    settings,
    storage,
    unwrap,
    type ExtensionErrorCode,
    type ServerEvents,
    type SettingValue,
    type Text
} from '@ruimte/extension/server';
import { carried, uncarried } from './carry';
import { hear, heard } from './heard';

const SHELL = 'probe-shell';
// What it says, typed once, as the client of an extension hears it typed with the same type.
const events = serverEvents<{ done: undefined; counted: { count: number } }>();

// As the module loads, as an extension that sets itself up from what it kept does.
const loads = (unwrap(await storage.machine.get<number>('loads')) ?? 0) + 1;

unwrap(await storage.machine.set('loads', loads));

const stopHearing = onEvent('chat.event', ({ chat, seq, change, item }) => hear(`${chat.id} ${seq} ${change} ${item}`));

onDispose(async () => {
    writeFileSync(join(machine.dataFolder, 'disposed'), 'yes');
    // The last write of a process lands, and a call that is none of storage is too late.
    const late = await inProject({ id: 'project-a' }).agents.run('Hi');

    await storage.machine.set('goodbye', late.ok ? 'answered' : late.error.code);
});

let toolRefused: string | null = null;

try {
    defineAgentTool<{ text: string }>({
        id: 'echo',
        description: 'Says the text back',
        parameters: { type: 'object', properties: { text: { type: 'string' } } },
        run: ({ text }, { caller, project }) => `${text}, for ${caller.id} in ${project.id}`
    });
} catch (e) {
    toolRefused = (e as Error).message;
}

// What `follows` had it follow, in the order it came.
const followed: { name: string; payload: object }[] = [];
const followedKeys: string[] = [];
const stopKeys: (() => void)[] = [];

const api = defineServer({
    async heard() {
        return heard();
    },
    async deaf() {
        stopHearing();
    },
    async breaksListeners() {
        const broken = (): never => {
            throw new Error('Broken');
        };

        onEvent('launch.status', broken);
        onEvent('launch.status', async () => broken());
        onEvent('launch.status', ({ launch }) => hear(`${launch.id} heard`));
        storage.machine.watch('broken', broken);
        storage.machine.watch('broken', async () => broken());
        storage.machine.watch('broken', () => hear('broken heard'));
    },
    async loads() {
        return [loads, unwrap(await storage.machine.get<number>('loads'))];
    },
    async finish() {
        emit('done', undefined);
        events.emit('counted', { count: loads });
    },
    async keep(key: string, value: number) {
        unwrap(await storage.machine.set(key, value));
    },
    async kept(key: string) {
        return unwrap(await storage.machine.get<number>(key)) ?? null;
    },
    // What a person chose for a project, or why the read was refused: a proposed part throws, where a Result would go unread.
    async chosen(projectId: string, key: string) {
        try {
            return unwrap(await inProject({ id: projectId }).projectSettings.get<string>(key)) ?? null;
        } catch (e) {
            return `refused: ${(e as Error).message}`;
        }
    },
    async forget(key: string) {
        unwrap(await storage.machine.delete(key));
    },
    async keys() {
        return unwrap(await storage.machine.keys());
    },
    /* The error a key gets that is none an extension may name. */
    async keepsUnder(key: string) {
        return storage.machine.set(key, 1).then(
            (kept) => (kept.ok ? null : kept.error.code),
            (e: Error) => `${e.name}: ${e.message}`
        );
    },
    // Made here, since it would cross the pipe as JSON first.
    async keepsPastTheBound(key: string, length: number) {
        return storage.machine.set(key, 'x'.repeat(length));
    },
    /* Follows a key of its storage, a field of its settings or one of a project's, and says what it heard with `followedKeys`. */
    async followsKey(of: 'storage' | 'settings' | 'projectSettings', key: string, projectId: string) {
        const store = { storage: storage.machine, settings, projectSettings: inProject({ id: projectId }).projectSettings }[of];

        stopKeys.push(store.watch(key, () => void followedKeys.push(`${of} ${key}`)));
    },
    async followedKeys() {
        return followedKeys;
    },
    async followsNoKey() {
        stopKeys.splice(0).forEach((stop) => stop());
    },
    async setting(key: string) {
        return unwrap(await settings.get<SettingValue>(key)) ?? null;
    },
    /* Which project called, as the call begins and after it waited for something of its own. */
    async whoCalls() {
        const first = callerProject();

        await storage.machine.get('loads');

        return [first, callerProject()];
    },
    async refuses(code: ExtensionErrorCode) {
        throw new ExtensionError(code, { t: 'notice', values: { count: 3 } });
    },
    async breaks() {
        throw new Error('It broke');
    },
    /* A refusal of Ruimte that `unwrap` throws on, out of the method. */
    async passesOn(projectId: string) {
        return unwrap(await inProject({ id: projectId }).agents.run('Hi')).text;
    },
    // What an extension prints is its own, also a line that reads as JSON.
    async prints() {
        console.debug('null');
        console.dir(42);

        return 'printed';
    },
    async send(projectId: string, chatId: string) {
        return inProject({ id: projectId }).chats.send({ id: chatId }, 'Hello');
    },
    // The keys go back too: a Result crosses as JSON, which drops a key set to undefined.
    async compacts(projectId: string, chatId: string) {
        const compacted = await inProject({ id: projectId }).chats.compact({ id: chatId });

        return compacted.ok ? { ok: true, keys: Object.keys(compacted), value: String(compacted.value) } : compacted;
    },
    async asks(projectId: string, prompt: string) {
        return inProject({ id: projectId }).agents.run(prompt);
    },
    // Stops reading once it has `take` pieces, or stops the run through its signal once it has `abortAfter`.
    async streams(projectId: string, prompt: string, { take = Infinity, abortAfter = Infinity }: { take?: number; abortAfter?: number } = {}) {
        const stop = new AbortController();
        const pieces: string[] = [];

        for await (const piece of inProject({ id: projectId }).agents.stream(prompt, { signal: stop.signal })) {
            pieces.push(piece.ok ? piece.value.text : `${piece.error.code}: ${piece.error.message}`);

            if (pieces.length === abortAfter) {
                stop.abort();
            } else if (pieces.length >= take) {
                break;
            }
        }

        return pieces;
    },
    async listsChats(projectId: string) {
        const listed = await inProject({ id: projectId }).chats.list();

        return listed.ok ? listed.value.map((chat) => `${chat.id} ${chat.status ?? 'none'}`) : listed;
    },
    async readsChat(projectId: string, chatId: string, since?: number) {
        return inProject({ id: projectId }).chats.read({ id: chatId }, since === undefined ? {} : { since });
    },
    // Whether an earlier process of it ran its `onDispose`, which writes in the folder that outlives it.
    async disposed() {
        return existsSync(join(machine.dataFolder, 'disposed'));
    },
    // Lets go of the answer at once, as a person who moved on does, and asks once more with a signal that already stopped.
    async asksAndLetsGo(projectId: string, prompt: string) {
        const { agents } = inProject({ id: projectId });
        const controller = new AbortController();
        const asked = agents.run(prompt, { signal: controller.signal });

        controller.abort(new Error('Not needed'));

        return [await asked, await agents.run(prompt, { signal: AbortSignal.abort(new Error('Too late')) })];
    },
    async ownNodes(projectId: string) {
        return inProject({ id: projectId }).canvas.ownNodes<{ count: number }>({ type: 'probe' });
    },
    // A string of `length` characters, which with its quotes and key is past a bound of that many bytes.
    async fillsNode(projectId: string, nodeId: string, length: number) {
        return inProject({ id: projectId }).canvas.update({ id: nodeId }, { data: { text: 'x'.repeat(length) } });
    },
    async updateNode(projectId: string, nodeId: string, count: number) {
        return inProject({ id: projectId }).canvas.update({ id: nodeId }, { title: `Probe ${count}`, data: { count }, dataVersion: 2 });
    },
    // Beside what storage holds under the same key, which a secret never reaches.
    async hide(value: string) {
        unwrap(await secrets.set('token', value));
        log.info('Kept a secret');
        log.error('Kept it badly');

        return [unwrap(await secrets.get('token')) ?? null, unwrap(await storage.machine.get<string>('token')) ?? null];
    },
    async unhide() {
        unwrap(await secrets.delete('token'));

        return unwrap(await secrets.get('token')) ?? null;
    },
    // The value of an answer, or the code and message of a refusal, as `unwrap` throws it.
    async unwraps(projectId: string, prompt: string) {
        try {
            return unwrap(await inProject({ id: projectId }).agents.run(prompt)).text;
        } catch (e) {
            return { code: (e as ExtensionError).code, message: (e as ExtensionError).message };
        }
    },
    // What each registration with a misspelled key says.
    async misspells() {
        const run = async () => '';
        const typo = <Options>(options: object): Options => options as Options;
        const tries: (() => unknown)[] = [
            () => defineAgentTool(typo({ id: 'typo', description: 'A typo', run, parameter: {} })),
            () => schedule(typo({ id: 'typo', run, evry: '5m' })),
            () => onEvent('chat.event', () => undefined, typo({ projects: 'project-a' }))
        ];

        return tries.map((attempt) => {
            try {
                attempt();

                return null;
            } catch (e) {
                return (e as Error).message;
            }
        });
    },
    async toolRefused() {
        return toolRefused;
    },
    async startsChat(projectId: string) {
        return inProject({ id: projectId }).agents.start({ prompt: 'Hello', title: 'Helper' });
    },
    async listsProjects() {
        return projects.list();
    },
    // A call by its path, for the scenarios both sides share: what an extension reads as a throw goes back as one.
    async project(projectId: string, call: string, args: unknown[]) {
        const [area, name] = call.split('.') as [string, string];
        const calls = (inProject({ id: projectId }) as unknown as Record<string, Record<string, (...values: unknown[]) => Promise<unknown>>>)[area];
        // A listener is no JSON, so a watch gets one here.
        const given = call === 'files.watch' ? [args[0], () => undefined] : args.map(uncarried);

        try {
            return { answer: carried(await calls![name]!(...given)) };
        } catch (e) {
            return { thrown: (e as Error).name, message: (e as Error).message };
        }
    },
    async follows(names: (keyof ServerEvents)[]) {
        for (const name of names) {
            onEvent(name, (payload) => void followed.push({ name, payload }));
        }
    },
    async followed() {
        return followed;
    }
});

// A provider registers as the module loads, where a refusal throws: kept, so a scenario reads why.
let profileRefused: string | null = null;

try {
    defineTerminalProfile({
        id: SHELL,
        title: { t: 'shell' },
        spawn: ({ project }) => ({ command: 'sh', env: { PROBE_PROJECT: project.id } })
    });
} catch (e) {
    profileRefused = (e as Error).message;
}

const terminalApi = defineServer({
    async profileRefused() {
        return profileRefused;
    },
    async opensShell(projectId: string) {
        return inProject({ id: projectId }).terminals.open({ profile: SHELL, title: 'Probe' });
    },
    async opensPlain(projectId: string) {
        return inProject({ id: projectId }).terminals.open();
    },
    async types(projectId: string, terminalId: string, text: string) {
        const typed = await inProject({ id: projectId }).terminals.write({ id: terminalId }, text);

        return typed.ok ? { ok: true, keys: Object.keys(typed), value: String(typed.value) } : typed;
    },
    async stopsTerminal(projectId: string, terminalId: string) {
        return inProject({ id: projectId }).terminals.stop({ id: terminalId });
    },
    async reads(projectId: string, terminalId: string) {
        return inProject({ id: projectId }).terminals.read({ id: terminalId });
    }
});

const LAUNCHES = 'probe-launches';
const PROBLEMS = 'probe-problems';
// What the launch source lists comes from here, so a scenario changes it and has the source say so.
let revision = 1;
let launchesBroken = false;
let launchesChanged: (() => void) | null = null;
let launchSourceRefused: string | null = null;
let problemSourceRefused: string | null = null;

try {
    defineLaunchSource({
        id: LAUNCHES,
        title: { t: 'launches' },
        list: () => {
            if (launchesBroken) {
                throw new ExtensionError('failed', { t: 'launchesBroken' });
            }

            return [
                {
                    id: 'serve',
                    name: 'Serve',
                    kind: 'service',
                    spawn: { command: 'sh', args: ['-c', 'serve'] },
                    fingerprint: `revision-${revision}`,
                    port: 4000
                },
                // No launch, so the machine leaves it out and says why.
                { id: 'Not An Id', name: 'Broken', kind: 'task', spawn: { command: 'true' }, fingerprint: 'none' }
            ];
        },
        watch: (_project, changed) => {
            launchesChanged = changed;

            return () => {
                launchesChanged = null;
            };
        }
    });
} catch (e) {
    launchSourceRefused = (e as Error).message;
}

try {
    defineProblemSource({ id: PROBLEMS, title: 'Probe problems' });
} catch (e) {
    problemSourceRefused = (e as Error).message;
}

const MACHINES = 'probe-machines';
let machineSourceRefused: string | null = null;

try {
    defineMachineSource({
        id: MACHINES,
        title: { t: 'machines' },
        list: () => [
            { id: 'box', title: 'Box', place: 'A box on this computer', running: false },
            { id: 'slow', title: 'Slow', place: 'A box that takes its time', running: false },
            { id: 'broken', title: 'Broken', place: 'A box with nothing to run', running: true },
            // No place, so the machine leaves it out and says why.
            { id: 'Not An Id', title: 'Unnamed', place: '', running: false }
        ],
        async start(candidate, { report, signal }) {
            report(`Describing ${candidate.id}`);

            if (candidate.id === 'slow') {
                // Answers only once the person stopped the start.
                await new Promise((_resolve, reject) => {
                    const stopped = (): void => reject(new Error('Stopped by the person'));

                    if (signal.aborted) {
                        stopped();
                    } else {
                        signal.addEventListener('abort', stopped);
                    }
                });
            }

            return {
                steps: candidate.id === 'broken' ? [] : [{ title: 'Start the box', spawn: { command: 'sh', args: ['-c', 'box up'] } }],
                inside: { command: 'box', args: ['exec', 'box'] },
                fingerprint: 'revision-1'
            };
        }
    });
} catch (e) {
    machineSourceRefused = (e as Error).message;
}

let agentProviderRefused: string | null = null;

try {
    defineAgentProvider({
        id: 'probe-agent',
        name: 'Probe agent',
        protocol: 'acp',
        spawn: () => ({ command: 'probe-agent', args: ['acp'], env: { PROBE_MODE: 'chat' } }),
        models: async () => [
            { id: 'probe-small', name: 'Small' },
            { id: 'probe-large', name: 'Large' }
        ]
    });
} catch (e) {
    agentProviderRefused = (e as Error).message;
}

const composerRefused: { reference: string | null; command: string | null } = { reference: null, command: null };

try {
    defineReference({
        id: 'probe-things',
        title: { t: 'things' },
        list: () => [
            { id: 'one', name: 'Thing one' },
            // No id, so the machine leaves it out and says why.
            { id: '', name: 'Unnamed' }
        ],
        read(item, { project }) {
            if (item.id !== 'one') {
                throw new Error(`The probe has no thing ${item.id}`);
            }

            return `${item.name} of ${project.id}`;
        }
    });
} catch (e) {
    composerRefused.reference = (e as Error).message;
}

try {
    defineSlashCommand({
        name: 'probe-echo',
        description: { t: 'echo' },
        run: (args, { project }) => (args === 'large' ? 'x'.repeat(100_001) : `You said ${args} in ${project.id}`)
    });
} catch (e) {
    composerRefused.command = (e as Error).message;
}

let uiSourceRefused: string | null = null;

try {
    defineUiSource({
        id: 'probe-rows',
        description: 'Rows of the probe',
        parameters: { type: 'object', properties: { count: { type: 'number' } } },
        read({ count }, { project }) {
            if (count === 'fail') {
                throw new Error('The probe has no rows today');
            }

            if (count === 'large') {
                return 'x'.repeat(40_000);
            }

            return { project: project.id, rows: Array.from({ length: Number(count ?? 0) }, (_unused, index) => ({ row: index + 1 })) };
        }
    });
    // No description, so the machine tells no agent of it.
    defineUiSource({ id: 'probe-vague', description: '', read: () => null });
} catch (e) {
    uiSourceRefused = (e as Error).message;
}

// What the channel was handed, in order.
const delivered: object[] = [];
let channelRefused: string | null = null;

try {
    defineNotificationChannel({
        id: 'probe-channel',
        title: { t: 'channel' },
        async deliver(notification) {
            if (notification.body === 'fail') {
                throw new Error('The channel is down');
            }

            delivered.push(notification);
        }
    });
} catch (e) {
    channelRefused = (e as Error).message;
}

defineNodeContext<{ count: number }>('probe', ({ id, title, data, view }, { project }) => [
    { text: `The probe counts ${data.count}` },
    { text: `${title} is ${id} in ${view.id} of ${project.id}` }
]);

// What it heard of the machine, in the shape it was handed. The second listener follows another project only.
const heardOfMachine: object[] = [];
const heardElsewhere: object[] = [];

onEvent('launch.status', (event) => void heardOfMachine.push({ 'launch.status': event }));
onEvent('project.opened', (event) => void heardOfMachine.push({ 'project.opened': event }));
onEvent('project.closed', (event) => void heardOfMachine.push({ 'project.closed': event }));
onEvent('launch.status', (event) => void heardElsewhere.push(event), { project: { id: 'another-project' } });

// What each watch of a file heard, by the path it follows, and how to stop it.
const fileChanges = new Map<string, number>();
const fileChangedPaths = new Map<string, (string[] | null)[]>();
const fileWatches = new Map<string, () => void>();
// The version each file read last, which a write against it names.
const readVersions = new Map<string, string>();

const providerApi = defineServer({
    async sourcesRefused() {
        return { launches: launchSourceRefused, problems: problemSourceRefused };
    },
    async machineSourceRefused() {
        return machineSourceRefused;
    },
    async linuxRuntime(arch?: 'arm64' | 'x64') {
        return machine.linuxRuntime(arch === undefined ? undefined : { arch });
    },
    async composerRefused() {
        return composerRefused;
    },
    async uiSourceRefused() {
        return uiSourceRefused;
    },
    async agentProviderRefused() {
        return agentProviderRefused;
    },
    async channelRefused() {
        return channelRefused;
    },
    async addsLanguageServer(name: string, command: string) {
        const added = await languageServers.add({ name, command, languages: ['probe'], patterns: ['*.probe'] });

        return added.ok ? { ok: true, keys: Object.keys(added), value: String(added.value) } : added;
    },
    /* Why the task was refused, or null for one that waits its turn. */
    async schedules(every: string) {
        try {
            schedule({ id: 'probe-tick', every, run: () => undefined });

            return null;
        } catch (e) {
            return (e as Error).message;
        }
    },
    async delivered() {
        return delivered;
    },
    /* Changes what the launch source lists, and says so if the machine asked it to. */
    async breaksLaunches(broken: boolean) {
        launchesBroken = broken;
    },
    async bump() {
        revision += 1;
        launchesChanged?.();
    },
    async machineHeard() {
        return { heard: heardOfMachine, elsewhere: heardElsewhere };
    },
    /* What a listener that starts now hears of the projects open already, also one that follows another project alone. */
    async opensHeard() {
        const heard: string[] = [];
        const stops = [
            onEvent('project.opened', ({ project }) => void heard.push(project.id)),
            onEvent('project.opened', ({ project }) => void heard.push(`elsewhere ${project.id}`), { project: { id: 'another-project' } })
        ];

        await new Promise((resolve) => setImmediate(resolve));
        stops.forEach((stop) => stop());

        return heard;
    },
    async reports(projectId: string, source: string, reported: { path: string; problems: object[] }[]) {
        const answer = await inProject({ id: projectId }).problems.report(source, reported as never);

        return answer.ok ? { ok: true, keys: Object.keys(answer), value: String(answer.value) } : answer;
    },
    /* `opens` is a view or a node by its id, a panel of the extension, or nothing. */
    async notifies(projectId: string, title: Text, opens?: string | { panel: string }) {
        const place = typeof opens === 'string' ? { opens: { id: opens } } : opens === undefined ? {} : { opens };

        return inProject({ id: projectId }).notifications.send({ title, body: 'Look at it', ...place });
    },
    async clears(projectId: string, source: string) {
        return inProject({ id: projectId }).problems.clear(source);
    },
    async readsFile(projectId: string, path: string) {
        return inProject({ id: projectId }).files.readText(path);
    },
    async listsFolder(projectId: string, folder: string) {
        const listed = await inProject({ id: projectId }).files.list(folder);

        return listed.ok ? listed.value.entries.map((entry) => `${entry.kind} ${entry.name}`) : listed;
    },
    async watchesFile(projectId: string, path: string) {
        const watching = await inProject({ id: projectId }).files.watch(path, (change) => {
            fileChanges.set(path, (fileChanges.get(path) ?? 0) + 1);
            fileChangedPaths.set(path, [...(fileChangedPaths.get(path) ?? []), change.paths]);
        });

        if (!watching.ok) {
            return watching;
        }

        fileWatches.set(path, watching.value);

        return null;
    },
    async unwatchesFile(path: string) {
        fileWatches.get(path)?.();
    },
    async fileChanges(path: string) {
        return fileChanges.get(path) ?? 0;
    },
    async fileChangedPaths(path: string) {
        return fileChangedPaths.get(path) ?? [];
    },
    async readsBytes(projectId: string, path: string) {
        const read = await inProject({ id: projectId }).files.readBytes(path);

        return read.ok ? { ok: true, value: [...read.value] } : read;
    },
    // Keeps the version it read, so `writesOverRead` changes only that one.
    async readsVersion(projectId: string, path: string) {
        const read = await inProject({ id: projectId }).files.readText(path, { version: true });

        if (!read.ok) {
            return read;
        }

        readVersions.set(path, read.value.version);

        return { ok: true, value: read.value.text };
    },
    async writesOverRead(projectId: string, path: string, text: string) {
        const written = await inProject({ id: projectId }).files.write(path, text, { version: readVersions.get(path) ?? 'never-read' });

        if (!written.ok) {
            return written;
        }

        readVersions.set(path, written.value);

        return { ok: true, value: null };
    },
    async writesText(projectId: string, path: string, text: string) {
        const written = await inProject({ id: projectId }).files.write(path, text);

        return written.ok ? { ok: true, value: typeof written.value } : written;
    },
    async writesBytes(projectId: string, path: string, bytes: number[]) {
        const written = await inProject({ id: projectId }).files.writeBytes(path, new Uint8Array(bytes));

        return written.ok ? { ok: true, value: typeof written.value } : written;
    },
    // Made here, since the bytes would cross the pipe as JSON first.
    async writesPastTheBound(projectId: string, path: string, bytes: number) {
        return inProject({ id: projectId }).files.writeBytes(path, new Uint8Array(bytes));
    },
    async findsFiles(projectId: string, options: { folder?: string; globs?: string[]; extensions?: string[]; limit?: number }) {
        return inProject({ id: projectId }).files.find(options);
    }
});

const contract = defineServer({ ...api, ...terminalApi, ...providerApi });

export type ContractServer = typeof contract;
export default contract;
