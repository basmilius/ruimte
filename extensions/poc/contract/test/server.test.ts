import type { Text } from '@ruimte/extension/server';
import { createTestServer } from '@ruimte/extension/testing';
import { answersOf, chatAnswers, HOLDS, machineAnswers, projectContract, repositoryAnswers } from '../contract/project';
import { playedAgent, serverContract, serverProjectWorld, type OpenServerWorld } from '../contract/server';
import type { ContractServer } from '../server';

const PERSON_TERMINAL = 'shell-1';

const openWorld: OpenServerWorld = async (permissions, { provenance, language, actions = {}, changed, ...manifest } = {}) => {
    let stopped = 0;
    const server = await createTestServer<ContractServer>({
        manifest: { permissions, ...manifest },
        ...(language === undefined ? {} : { language }),
        ...(provenance === undefined ? {} : { provenance }),
        project: {
            id: 'project-a',
            views: [{ id: 'probe-view', name: 'Probe' }],
            nodes: [
                { id: 'chat-1', kind: 'chat', view: 'probe-view' },
                { id: 'other-1', kind: 'note', view: 'probe-view' },
                { id: 'probe-1', title: 'Probe', view: 'probe-view', extension: { type: 'probe', data: { count: 1 } } }
            ]
        },
        terminals: [{ id: PERSON_TERMINAL }],
        answers: {
            ...answersOf(actions),
            ...repositoryAnswers(changed),
            'database.connections': () => HOLDS.connections,
            'database.query': () => HOLDS.rows,
            ...chatAnswers(),
            ...machineAnswers(),
            'agents.run': (prompt) => ({ text: `Answer to ${prompt}` }),
            'agents.stream': (prompt, { signal }) => playedAgent(prompt, signal, () => (stopped += 1)),
            'chats.list': () => [{ id: 'chat-1', provider: 'claude', status: 'idle', model: null, cwd: '/work' }],
            'chats.read': (_chat, { since } = {}) =>
                since === undefined ? { text: 'The thread', seq: 4, whole: true } : { text: `After ${since}`, seq: 4, whole: false },
            'terminals.read': () => 'The screen',
            'machine.linuxRuntime': ({ arch = 'arm64' }) => ({
                version: '1.0.0',
                folder: `/runtimes/linux-${arch}`,
                step: { title: 'Get Ruimte for Linux', spawn: { command: 'ruimte', args: ['linux-runtime', arch] } }
            })
        }
    });
    const terminal = (id: string) => server.terminals.find((candidate) => candidate.id === id);

    return {
        project: 'project-a',
        call: (method, ...args) => server.call(method as never, ...(args as [never])),
        from: (project) => server.callFrom(project),
        chooses: async (key, value, project) => {
            if (project === undefined) {
                server.setSetting(key, value);
            } else {
                server.setProjectSetting(key, value, { id: project });
            }
        },
        fire: (name, payload) => server.fire(name as 'launch.status', payload as never),
        chatChanged: (chatId, seq, item) => server.fire('chat.event', { project: { id: 'project-a' }, chat: { id: chatId }, seq, change: 'item', item }),
        stopProcess: () => server.dispose(),
        tool: (id, input, caller) => server.tool(id).run(input, { caller: { id: caller } }),
        logs: async () => server.logs,
        emitted: async () => server.emitted,
        notified: async () =>
            server.asked.flatMap(({ method, args, result }) => {
                const [sent] = args as { title: Text; body: Text; opens?: { id: string } | { panel: string } }[];

                if (method !== 'notifications.send' || !result.ok || sent === undefined) {
                    return [];
                }

                const { title, body, opens } = sent;

                return [{ title: server.say(title), body: server.say(body), opens: opens === undefined ? null : 'panel' in opens ? opens.panel : opens.id }];
            }),
        personTerminal: PERSON_TERMINAL,
        typed: async (id) => terminal(id)?.written.join('') ?? '',
        variable: async (id, name) => terminal(id)?.spawn?.env?.[name],
        waits: async (id) => {
            const waiting = terminal(id);

            if (waiting !== undefined) {
                waiting.needsYou = true;
            }
        },
        profile: async (id) => server.profile(id).title,
        launchFailure: (source) =>
            server
                .launchSource(source)
                .list()
                .then(
                    () => null,
                    (e: Error) => e.message
                ),
        launches: async (source) => ({ title: server.launchSource(source).title, launches: await server.launchSource(source).list() }),
        languageServers: async () => server.languageServers,
        nodeContext: (type, data) => server.nodeContext(type, data, { id: 'probe-1', title: 'Probe', view: { id: 'probe-view' } }),
        launchChanges: async (source) => server.launchSource(source).changes,
        unfollowLaunches: (source) => server.launchSource(source).stop(),
        machines: async (source) => ({ title: server.machineSource(source).title, candidates: await server.machineSource(source).list() }),
        machineStart: async (source, candidate, stopped) => {
            const stop = new AbortController();

            if (stopped) {
                stop.abort();
            }

            try {
                return { ...(await server.machineSource(source).start(candidate, { signal: stop.signal })), failure: null };
            } catch (e) {
                return { start: null, reports: [], failure: (e as Error).message };
            }
        },
        composer: async () => {
            // A test server lists what the module defined; one it could not define offers nothing, as on the machine.
            const defined = <Value>(read: () => Value): Value | null => {
                try {
                    return read();
                } catch {
                    return null;
                }
            };
            const things = defined(() => server.reference('probe-things'));
            const echo = defined(() => server.slashCommand('probe-echo'));

            return {
                references: things === null ? [] : (await things.list()).map((item) => ({ reference: 'probe-things', title: things.title, ...item })),
                commands: echo === null ? [] : [{ name: 'probe-echo', description: echo.description }]
            };
        },
        pick: async (reference, item) => server.reference(reference).read(item),
        slash: async (name, args) => server.slashCommand(name).run(args),
        agent: async (id) => {
            const { kind, name, spawn, models } = await server.agentProvider(id);

            return { kind, name, command: [spawn.command, ...(spawn.args ?? [])], env: spawn.env ?? {}, models };
        },
        uiSource: async (id) => {
            const { read: _read, ...told } = server.uiSource(id);

            return told;
        },
        readUi: async (id, args) => {
            try {
                return { value: await server.uiSource(id).read(args) };
            } catch (e) {
                return { failure: (e as Error).message };
            }
        },
        notify: async (channel, body, reason) => ({
            title: server.notificationChannel(channel).title,
            delivered: await server.notificationChannel(channel).deliver({ body, reason })
        }),
        launchIs: (launch, state, exitCode) => server.fire('launch.status', { project: { id: 'project-a' }, launch: { id: launch }, state, exitCode }),
        projectIs: (open) => {
            // The test server told of its own project once `server/` followed `project.opened`.
            if (!open) {
                server.fire('project.closed', { project: { id: 'project-a' } });
            }
        },
        problems: async () =>
            server.problems.flatMap(({ source, files }) =>
                files.map((file) => ({ source, path: file.path, messages: file.problems.map((problem) => problem.message) }))
            ),
        streamsStopped: async () => stopped,
        writeFile: async (path, text) => server.writeFile(path, text)
    };
};

serverContract(openWorld);
projectContract(serverProjectWorld(openWorld));
