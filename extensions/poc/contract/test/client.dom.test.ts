import { afterEach, describe, expect, jest, test } from 'bun:test';
import * as client from '@ruimte/extension/client';
import { createTestHost, createTestServer, refusal, type TestNode, type TestScreen } from '@ruimte/extension/testing';
import * as ui from '@ruimte/extension/ui';
import { createElement, use, useEffect, useState } from 'react';
import {
    clientContract,
    clientProjectWorld,
    NAME,
    SEED,
    type ContractScreen,
    type DefinedKind,
    type OpenClientWorld,
    type SeedAgent,
    type WorldSeed
} from '../contract/client';
import { answersOf, chatAnswers, HOLDS, machineAnswers, projectContract, repositoryAnswers } from '../contract/project';
import type { ContractServer } from '../server';

async function* streamOf(pieces: string[], end: WorldSeed['streamEnd'], signal: AbortSignal): AsyncGenerator<string> {
    yield* pieces;

    if (end === 'waits') {
        await new Promise((resolve) => signal.addEventListener('abort', resolve));
    } else if (end !== undefined) {
        throw new Error(end.fails);
    }
}

/* An artifact of the seed as `artifacts.list` answers it. */
function artifactOf({ id, title }: { id: string; title: string }): client.ArtifactSummary {
    return { id, title, kind: 'other', key: null, createdAt: 1, latest: { id: `${id}-1`, number: 1, createdAt: 1, files: [] }, versions: 1 };
}

/* The desktop app's print as the test host answers it: the bytes of the PDF, or the failure it gives. */
function printerOf(printer: WorldSeed['printer'], htmlDocument: string | undefined): (target: unknown, options: { format: string }) => Uint8Array {
    return (_target, options) => {
        if (options.format === 'html' && htmlDocument !== undefined) {
            return new TextEncoder().encode(htmlDocument);
        }

        if (printer === undefined) {
            throw refusal('unavailable', 'Rendering to PDF needs the desktop app');
        }

        if ('fails' in printer) {
            throw refusal(printer.fails.code, printer.fails.message);
        }

        return printer.pdf;
    };
}

/* The person in the desktop app's print dialog, as the test host answers it. */
function dialogOf(printer: NonNullable<WorldSeed['printer']>): () => boolean {
    return () => {
        if ('fails' in printer) {
            throw refusal(printer.fails.code, printer.fails.message);
        }

        return printer.dialog !== 'cancel';
    };
}

/* What the machine reports of a seeded agent, as the test host takes it. */
function agentOf(agent: SeedAgent): Pick<TestNode, 'agent' | 'subagents'> {
    const waits = agent.doing !== 'turn';

    return {
        agent: { provider: agent.provider, status: waits ? 'needsYou' : 'running', activity: waits ? null : 'turn', snoozed: agent.doing === 'snoozed' },
        ...(agent.subagents === undefined ? {} : { subagents: agent.subagents.map((kid) => (kid.node === undefined ? {} : { node: kid.node })) })
    };
}

function counting(screen: TestScreen): ContractScreen {
    return { ...screen, count: (selector) => screen.container.querySelectorAll(selector).length };
}

const openWorld: OpenClientWorld = async (permissions, seed = {}) => {
    const nodes: TestNode[] = (seed.nodes ?? []).map((node) =>
        node.kind === 'extension'
            ? { id: node.id, extension: { type: node.type, data: node.data } }
            : {
                  id: node.id,
                  kind: node.kind,
                  title: node.title,
                  text: node.text,
                  ...(node.view === undefined ? {} : { view: node.view }),
                  ...(node.agent === undefined ? {} : agentOf(node.agent)),
                  ...(node.color === undefined ? {} : { color: node.color }),
                  ...(node.hidden === undefined ? {} : { hidden: node.hidden }),
                  ...(node.at === undefined ? {} : { bounds: { ...node.at, width: 320, height: 200 } })
              }
    );
    const views = [
        SEED.view,
        ...(seed.views ?? []),
        ...(seed.nodes ?? []).flatMap((node) => ('view' in node && node.view !== undefined ? [{ id: node.view, kind: 'canvas', name: node.view }] : []))
    ];
    let stopped = false;
    const sent: { chat: string; text: string }[] = [];
    // The chats the machine runs, in the shape `chats.list` promises, as the machine's own rule reads them off the seed.
    const chats = (seed.nodes ?? []).flatMap((node) =>
        node.kind === 'chat' && node.agent !== undefined
            ? [{ id: node.id, provider: node.agent.provider, status: agentOf(node.agent).agent?.status ?? 'idle', model: null, cwd: SEED.project.folder }]
            : []
    );
    const asked = Promise.withResolvers<void>();
    const start = Promise.withResolvers<void>();
    const host = await createTestHost({
        manifest: {
            name: NAME,
            permissions,
            ...(seed.proposed === undefined ? {} : { proposed: seed.proposed }),
            ...(seed.provides === undefined ? {} : { provides: seed.provides })
        },
        ...(seed.provenance === undefined ? {} : { provenance: seed.provenance }),
        project: { ...SEED.project, views, nodes: [SEED.node, ...nodes] },
        ...(seed.files === undefined ? {} : { files: seed.files }),
        machine: SEED.machine,
        ...(seed.providers === undefined ? {} : { providers: seed.providers }),
        answers: {
            'agents.run': (_prompt, { signal }) => {
                asked.resolve();

                if (seed.streamEnd !== 'waits') {
                    return { text: (seed.stream ?? []).join('') };
                }

                // A run that waits ends once it is stopped, as the machine's own run does.
                return new Promise((resolve) => {
                    signal.addEventListener('abort', () => {
                        stopped = true;
                        resolve({ text: '' });
                    });
                });
            },
            'chats.list': () => chats,
            ...chatAnswers(),
            ...machineAnswers(),
            'chats.send': (chat, text) => {
                sent.push({ chat: chat.id, text });

                return HOLDS.sent;
            },
            ...(seed.person === undefined
                ? {}
                : { confirm: true, prompt: seed.person.prompt, pick: seed.person.pick, overlays: { probe: () => seed.person?.overlay ?? null } }),
            ...(seed.declines === undefined ? {} : { confirm: false }),
            ...(seed.server === undefined ? {} : { server: seed.server }),
            ...answersOf(seed.actions ?? {}),
            ...repositoryAnswers(seed.changed),
            ...(seed.artifacts === undefined ? {} : { 'artifacts.list': () => (seed.artifacts ?? []).map(artifactOf) }),
            // A value rather than a function, so it comes after what the answers of the project say of it.
            'usage.limits': seed.limits ?? HOLDS.limits,
            'database.connections': () => HOLDS.connections,
            'database.query': () => HOLDS.rows,
            ...(seed.dialogs === undefined ? {} : { saveFile: seed.dialogs.save, pickFile: seed.dialogs.pick }),
            ...(seed.dialogs?.folder === undefined ? {} : { pickFolder: seed.dialogs.folder }),
            ...(seed.printer === undefined && seed.htmlDocument === undefined ? {} : { render: printerOf(seed.printer, seed.htmlDocument) }),
            ...(seed.printer === undefined ? {} : { print: dialogOf(seed.printer) }),
            ...(seed.clipboard === undefined
                ? {}
                : {
                      copy: () => {
                          throw seed.clipboard === 'refused'
                              ? refusal('refused', 'The clipboard refused the copy: Document is not focused.')
                              : refusal('unavailable', 'This window cannot copy png');
                      }
                  }),
            ...(seed.stream === undefined
                ? {}
                : {
                      'agents.stream': (_prompt, { signal }) => {
                          signal.addEventListener('abort', () => {
                              stopped = true;
                          });
                          asked.resolve();

                          // Its pieces once it may start, whether or not it was stopped meanwhile.
                          if (seed.streamStart === 'held') {
                              return start.promise.then(() => seed.stream ?? []);
                          }

                          return streamOf(seed.stream ?? [], seed.streamEnd, signal);
                      }
                  })
        }
    });

    return {
        api: client,
        ui,
        createElement: createElement as (type: unknown, props?: object | null, ...children: unknown[]) => unknown,
        render: async (component) => counting(await host.render(component as () => null)),
        renderNode: async (type, nodeId) => counting(await host.render(host.node(type), { node: nodeId })),
        reconnect: async () => host.reconnect(),
        letGo: () => host.dispose(),
        fromOtherWindow: async (write) => {
            if ('storage' in write) {
                host.setStorage('computer', write.storage, write.value);
            } else {
                host.setSetting(write.setting, write.value);
            }
        },
        fromServer: async (write) => host.setStorage('machine', write.storage, write.value),
        holdStorage() {
            const release = host.holdStorage();

            return async () => release();
        },
        fileChanged: async (path) => host.changeFile(path),
        streamStopped: () => stopped,
        streamAsked: () => asked.promise,
        letStreamStart: () => start.resolve(),
        nodes: () => host.canvas.nodes().map((node) => node.id),
        started: () => {
            const views = host.views();

            return host.agents.calls
                .flatMap((call) => (call.method === 'agents.start' && call.result.ok ? [(call.result.value as { id: string }).id] : []))
                .map((id) => (views.some((view) => view.id === id) ? 'view' : 'canvas'));
        },
        slot: (action, place, extra) => host.slot(host.action(action), place, extra)?.title ?? null,
        run: (action, place, extra) => host.run(host.action(action), place, extra),
        select: (ids) => host.select(ids),
        showChat: (id) => host.showChat(id),
        finishTurn: async (chatId) => {
            host.fire('agent.status', { node: { id: chatId }, status: 'idle', activity: null });
        },
        notes: () => host.canvas.notes().map(({ title, text }) => ({ title, text })),
        links: () => host.canvas.links(),
        failures: () => host.notifications.flatMap(({ text, detail }) => (detail === undefined ? [] : [{ text, detail }])),
        typed: () => host.terminals.flatMap((terminal) => terminal.written.map((text) => ({ terminal: terminal.id, text }))),
        focused: () => [...host.focused],
        revealed: () => host.canvas.revealed(),
        inFront: () => host.views().find((view) => view.active)?.id ?? null,
        panel: () => Object.entries(host.panels).find(([, panel]) => panel.open)?.[0] ?? null,
        opened: () => host.opened.flatMap(({ kind, id }) => (kind === 'settings' ? [kind] : kind === 'url' ? [id ?? ''] : [])),
        fileIcon: async (path) => host.fileIconOf(path),
        // An extension under test is never one Ruimte ships, which alone gets a section of its own.
        settingsSections: () => [],
        settingsTabs: () =>
            host.definitions.flatMap(({ kind, definition }) =>
                kind === 'settings'
                    ? ((definition.tabs ?? []) as client.SettingsTab[]).map((tab) => ({
                          label: host.say(tab.label),
                          fields: ('fields' in tab ? tab.fields : 'groups' in tab ? tab.groups.flatMap((group) => group.fields) : []).map((each) =>
                              host.say(each.label)
                          )
                      }))
                    : []
            ),
        projectSettings: () => host.definitions.flatMap(({ kind, definition }) => (kind === 'projectSettings' ? [host.say(definition.title ?? NAME)] : [])),
        languageOf: (path) => host.languageOf(path),
        openEditor: async (path) => {
            const editor = host.openEditor(path);

            return {
                async select(from, to) {
                    const lines = (seed.files?.[path] ?? '').split('\n').slice(from.line - 1, to.line);
                    const text = lines
                        .map((line, index) => line.slice(index === 0 ? from.column - 1 : 0, index === lines.length - 1 ? to.column - 1 : undefined))
                        .join('\n');

                    await editor.select({ ...from, endLine: to.line, endColumn: to.column, text });
                },
                marks: () => editor.decorations().map(({ line, endLine, kind }) => ({ line, endLine, kind })),
                close: async () => editor.close()
            };
        },
        setLanguage: async (language) => host.setLanguage(language),
        chooseProjectSetting: async (key, value) => host.setProjectSetting(key, value),
        chooseMachineSetting: async (key, value) => host.setSetting(key, value),
        defined: (kind) =>
            host.definitions.flatMap(({ kind: recorded, definition }) =>
                recorded === DEFINED_KINDS[kind] ? [String((definition as { id?: string; language?: string }).id ?? definition.language)] : []
            ),
        fromServerEvent: async (name, payload) => host.emit(name, payload),
        removeView: async (id) => host.fire('view.removed', { view: { id } }),
        goTo: async (project) => host.openProject(project),
        openedArtifacts: () => host.opened.flatMap(({ kind, id }) => (kind === 'artifact' && id !== undefined ? [id] : [])),
        openedDiff: () => {
            const { id, params } = host.opened.findLast(({ kind }) => kind === 'diff') ?? {};

            return id === undefined ? null : { path: `${SEED.project.folder}/${id}`, staged: (params as { staged?: boolean } | undefined)?.staged === true };
        },
        openedAt: () => {
            const { id, params } = host.opened.findLast(({ kind }) => kind === 'file') ?? {};

            return id === undefined || params === undefined ? null : { path: `${SEED.project.folder}/${id}`, ...(params as { line: number; column?: number }) };
        },
        fromMachine: async (name, payload) => host.fire(name as 'chat.event', payload as never),
        sent: () => [...sent],
        notified: () => host.notifications.flatMap(({ text, tone }) => (tone === 'error' ? [] : [text])),
        saved: () => host.saved.map(({ path, bytes }) => ({ path, bytes })),
        toasts: () => host.toasts.map(({ title, state, text, reveal }) => ({ title, state, text, reveal })),
        copied: async () => [...host.clipboard]
    };
};

clientContract(openWorld);
projectContract(clientProjectWorld(openWorld));

/* What the test host records each define function under. */
const DEFINED_KINDS: Record<DefinedKind, string> = {
    definePanel: 'panel',
    defineSidebarCard: 'sidebarCard',
    defineFileViewer: 'fileViewer',
    defineDiffViewer: 'diffViewer',
    defineMarkdownBlock: 'markdownBlock',
    defineToolResult: 'toolResult',
    definePaletteSource: 'paletteSource',
    defineCommand: 'command',
    defineTemplate: 'template',
    defineVoiceAction: 'voiceAction',
    defineMenu: 'menu',
    defineWidget: 'widget'
};

describe('a test host', () => {
    afterEach(() => {
        jest.useRealTimers();
    });

    test('draws, presses and waits under fake timers, which only the test moves on', async () => {
        jest.useFakeTimers();

        const host = await createTestHost();
        const Later = () => {
            const [done, setDone] = useState(false);

            return createElement('button', { type: 'button', onClick: () => void setTimeout(() => setDone(true), 1000) }, done ? 'Done' : 'Start');
        };
        const screen = await host.render(Later);

        await screen.click('Start');

        expect(screen.text()).toBe('Start');

        jest.advanceTimersByTime(1000);
        await screen.until(() => screen.text() === 'Done');
    });

    test('waits for work that takes many turns of the event loop, however few of them a fast computer needs', async () => {
        const host = await createTestHost();
        const slow = async (): Promise<void> => {
            for (let turns = 0; turns < 2000; turns++) {
                await new Promise((resolve) => setImmediate(resolve));
            }
        };
        const Slow = (): string => {
            const [done, setDone] = useState(false);

            useEffect(() => void slow().then(() => setDone(true)), []);

            return done ? 'done' : 'at work';
        };
        const first = slow();
        // Suspends until the same work is done, as a surface with a lazy import does.
        const Suspended = (): string => {
            use(first);

            return 'here';
        };
        const screen = await host.render(Slow);

        await screen.until(() => screen.text() === 'done');

        expect((await host.render(Suspended)).text()).toBe('here');
    });

    test('fails at once on an option or answer it would never read, and names where an answer goes', async () => {
        const server = { greeting: () => 'Hello' };

        await expect(createTestHost({ server } as never)).rejects.toThrow('createTestHost takes server under answers, not beside it');
        await expect(createTestHost({ selected: ['a'] } as never)).rejects.toThrow('createTestHost has no option selected');
        await expect(createTestHost({ answers: { 'machine.run': () => null } } as never)).rejects.toThrow('createTestHost answers nothing under machine.run');
        await expect(createTestServer({ project: { file: {} } } as never)).rejects.toThrow(
            'createTestServer has no option "project.file", did you mean "project.files"?'
        );
    });

    test("shares the machine's storage with a test server it is handed, both ways", async () => {
        const server = await createTestServer<ContractServer>();
        const host = await createTestHost({ answers: { server } });
        const Count = () => {
            const [count, setCount] = client.useStorage('count', 0, 'machine');

            return createElement('button', { type: 'button', onClick: () => setCount(count + 1) }, `count ${count}`);
        };
        const screen = await host.render(Count);

        await screen.click('count 0');

        expect(await server.call('kept', 'count')).toEqual({ ok: true, value: 1 });

        await server.call('keep', 'count', 5);
        await screen.until(() => screen.text() === 'count 5');
    });

    test('answers a save by the name the person gave, a picked file and a copy as the person did, and keeps what each got', async () => {
        const picked = { name: 'notes.txt', bytes: new TextEncoder().encode('Hi') };
        const host = await createTestHost({ answers: { saveFile: '/Users/me/plan.pdf', pickFile: picked, pickFolder: '/Users/me/plans' } });

        const bytes = new TextEncoder().encode('PDF');

        expect(await client.host.saveFile({ name: 'report.pdf', bytes, mime: 'application/pdf' })).toEqual({ ok: true, value: '/Users/me/plan.pdf' });
        expect(await client.host.pickFile({ extensions: ['txt'] })).toEqual({ ok: true, value: picked });
        expect(await client.host.copy('Hi')).toEqual({ ok: true, value: undefined });
        expect(await client.host.copy({ text: 'Hi', html: '<b>Hi</b>' })).toEqual({ ok: true, value: undefined });
        expect(await client.host.pickFolder()).toEqual({ ok: true, value: '/Users/me/plans' });
        expect(host.saved).toEqual([{ name: 'report.pdf', mime: 'application/pdf', bytes, path: '/Users/me/plan.pdf' }]);
        expect(host.copied).toEqual(['Hi']);
        expect(host.clipboard).toEqual([{ text: 'Hi', html: '<b>Hi</b>' }]);
        expect(host.dialogs.map((dialog) => dialog.kind)).toEqual(['save', 'file', 'folder']);
    });

    test('answers null for a save and a pick the person closed, and keeps nothing', async () => {
        const host = await createTestHost({ answers: { saveFile: null, pickFile: null, pickFolder: null } });

        expect(await client.host.saveFile({ name: 'report.pdf', bytes: new Uint8Array([1]), mime: 'application/pdf' })).toEqual({ ok: true, value: null });
        expect(await client.host.pickFile()).toEqual({ ok: true, value: null });
        expect(await client.host.pickFolder()).toEqual({ ok: true, value: null });
        expect(host.saved).toEqual([]);
    });

    test('answers unavailable for a dialog and a document no answer is given for, as a browser does', async () => {
        await createTestHost();

        const answers = [
            await client.host.saveFile({ name: 'report.pdf', bytes: new Uint8Array([1]), mime: 'application/pdf' }),
            await client.host.pickFile(),
            await client.host.pickFolder(),
            await client.host.render({ html: '<p>Hi</p>' }, { format: 'pdf' })
        ];

        expect(answers.map((answer) => (answer.ok ? null : answer.error.code))).toEqual(['unavailable', 'unavailable', 'unavailable', 'unavailable']);
    });

    test('answers a render with the bytes a test gives, and cancelled once its signal stops it', async () => {
        const pdf = new TextEncoder().encode('%PDF');
        const stopping = new AbortController();

        await createTestHost({
            answers: { render: (_target, options) => (options.title === 'Slow' ? new Promise<Uint8Array>(() => undefined) : pdf) }
        });

        expect(await client.host.render({ html: '<p>Hi</p>' }, { format: 'pdf' })).toEqual({ ok: true, value: pdf });

        const slow = client.host.render({ html: '<p>Hi</p>' }, { format: 'pdf', title: 'Slow', signal: stopping.signal });

        stopping.abort();

        expect(await slow).toMatchObject({ ok: false, error: { code: 'cancelled' } });
    });
});
