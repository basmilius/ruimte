import { afterEach, describe, expect, jest, test } from 'bun:test';
import * as client from '@ruimte/extension/client';
import { createTestHost, createTestServer, type TestNode } from '@ruimte/extension/testing';
import * as ui from '@ruimte/extension/ui';
import { createElement, useState } from 'react';
import { clientContract, NAME, SEED, type DefinedKind, type SeedAgent, type WorldSeed } from '../contract/client';
import type { ContractServer } from '../server';

async function* streamOf(pieces: string[], end: WorldSeed['streamEnd'], signal: AbortSignal): AsyncGenerator<string> {
    yield* pieces;

    if (end === 'waits') {
        await new Promise((resolve) => signal.addEventListener('abort', resolve));
    } else if (end !== undefined) {
        throw new Error(end.fails);
    }
}

/* What the machine reports of a seeded agent, as the test host takes it. */
function agentOf(agent: SeedAgent): Pick<TestNode, 'agent' | 'subagents'> {
    const waits = agent.doing !== 'turn';

    return {
        agent: { provider: agent.provider, status: waits ? 'needsYou' : 'running', activity: waits ? null : 'turn', snoozed: agent.doing === 'snoozed' },
        ...(agent.subagents === undefined ? {} : { subagents: agent.subagents.map((kid) => (kid.node === undefined ? {} : { node: kid.node })) })
    };
}

clientContract(async (permissions, seed = {}) => {
    const nodes: TestNode[] = (seed.nodes ?? []).map((node) =>
        node.kind === 'extension'
            ? { id: node.id, extension: { type: node.type, data: node.data, ...(node.dataVersion === undefined ? {} : { dataVersion: node.dataVersion }) } }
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
        machine: SEED.machine,
        ...(seed.providers === undefined ? {} : { providers: seed.providers }),
        ...(seed.visible === undefined ? {} : { canvas: { visible: seed.visible } }),
        answers: {
            'agents.run': ({ signal }) => {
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
            'chats.send': (chat, text) => void sent.push({ chat: chat.id, text }),
            ...(seed.limits === undefined ? {} : { 'usage.limits': seed.limits }),
            ...(seed.person === undefined
                ? {}
                : { confirm: true, prompt: seed.person.prompt, pick: seed.person.pick, overlays: { probe: () => seed.person?.overlay ?? null } }),
            ...(seed.server === undefined ? {} : { server: seed.server }),
            ...(seed.actions === undefined ? {} : { 'machine.run': seed.actions }),
            ...(seed.stream === undefined
                ? {}
                : {
                      'agents.stream': ({ signal }) => {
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
        render: (component) => host.render(component as () => null),
        renderNode: (type, nodeId) => host.render(host.node(type), { node: nodeId }),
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
            host.fire('agent.status', { node: { id: chatId }, status: 'idle' });
            host.fire('chat.turnFinished', { chat: { id: chatId } });
        },
        notes: () => host.canvas.notes().map(({ title, text }) => ({ title, text })),
        links: () => host.canvas.links(),
        failures: () => host.notifications.flatMap(({ text, detail }) => (detail === undefined ? [] : [{ text, detail }])),
        typed: () => host.terminals.flatMap((terminal) => terminal.written.map((text) => ({ terminal: terminal.id, text }))),
        focused: () => [...host.focused],
        // An extension under test is never one Ruimte ships, which alone gets a section of its own.
        settingsSections: () => [],
        settingsTabs: () =>
            host.definitions.flatMap(({ kind, definition }) =>
                kind === 'settings'
                    ? ((definition.tabs ?? []) as client.SettingsTab[]).map((tab) => ({
                          label: tab.label,
                          fields: ('fields' in tab ? tab.fields : 'groups' in tab ? tab.groups.flatMap((group) => group.fields) : []).map((each) => each.label)
                      }))
                    : []
            ),
        projectSettings: () => host.definitions.flatMap(({ kind, definition }) => (kind === 'projectSettings' ? [definition.title ?? NAME] : [])),
        languageOf: (path) => host.languageOf(path),
        openEditor: async (path) => {
            const editor = host.openEditor(path);

            return {
                marks: () => editor.decorations().map(({ line, endLine, kind }) => ({ line, endLine, kind })),
                close: async () => editor.close()
            };
        },
        chooseProjectSetting: async (key, value) => host.setProjectSetting(key, value),
        defined: (kind) =>
            host.definitions.flatMap(({ kind: recorded, definition }) =>
                recorded === DEFINED_KINDS[kind] ? [String((definition as { id?: string; language?: string }).id ?? definition.language)] : []
            ),
        fromServerEvent: async (name, payload) => host.emit(name, payload),
        sent: () => [...sent],
        notified: () => host.notifications.flatMap(({ text, tone }) => (tone === 'error' ? [] : [text]))
    };
});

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

    test('fails at once on an option or answer it would never read, and names where an answer goes', async () => {
        const server = { greeting: () => 'Hello' };

        await expect(createTestHost({ server } as never)).rejects.toThrow('createTestHost takes server under answers, not beside it');
        await expect(createTestHost({ selected: ['a'] } as never)).rejects.toThrow('createTestHost has no option selected');
        await expect(createTestHost({ answers: { 'launches.start': () => null } } as never)).rejects.toThrow(
            'createTestHost answers nothing under launches.start'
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
        const host = await createTestHost({ answers: { saveFile: 'plan.pdf', pickFile: picked, pickFolder: '/Users/me/plans' } });

        expect(await client.host.saveFile({ name: 'report.pdf', data: 'PDF', mime: 'application/pdf' })).toEqual({
            ok: true,
            value: { name: 'plan.pdf', finished: true }
        });
        expect(await client.host.pickFile({ extensions: ['txt'] })).toEqual({ ok: true, value: picked });
        expect(await client.host.copy('Hi')).toEqual({ ok: true, value: undefined });
        expect(await client.host.copy({ text: 'Hi', html: '<b>Hi</b>' })).toEqual({ ok: true, value: undefined });
        expect(await client.host.pickFolder()).toEqual({ ok: true, value: '/Users/me/plans' });
        expect(host.saved).toEqual([{ name: 'plan.pdf', mime: 'application/pdf', data: 'PDF' }]);
        expect(host.copied).toEqual(['Hi', { text: 'Hi', html: '<b>Hi</b>' }]);
        expect(host.dialogs.map((dialog) => dialog.kind)).toEqual(['save', 'file', 'folder']);
    });

    test('answers null for a save and a pick the person closed, and keeps nothing', async () => {
        const host = await createTestHost();

        expect(await client.host.saveFile({ name: 'report.pdf', data: 'PDF', mime: 'application/pdf' })).toEqual({ ok: true, value: null });
        expect(await client.host.pickFile()).toEqual({ ok: true, value: null });
        expect(await client.host.pickFolder()).toEqual({ ok: true, value: null });
        expect(host.saved).toEqual([]);
    });

    test('answers limit for a picked file over maxBytes, and refuses a copy of nothing as a mistake', async () => {
        await createTestHost({ answers: { pickFile: { name: 'big.bin', bytes: new Uint8Array(8) } } });

        expect(await client.host.pickFile({ maxBytes: 4 })).toMatchObject({ ok: false, error: { code: 'limit' } });
        await expect(client.host.copy({} as client.CopyContent)).rejects.toThrow(TypeError);
    });

    test('answers a render as a PDF ready to save, with the props it was given', async () => {
        const asked: unknown[] = [];

        await createTestHost({
            manifest: { permissions: { 'files.read': 'Renders a plan' } },
            answers: {
                'render.file': () => new TextEncoder().encode('%PDF-file'),
                'render.component': (options) => {
                    asked.push(options.props);

                    return new TextEncoder().encode('%PDF-component');
                }
            }
        });

        const file = await client.render.file('notes.md', { format: 'pdf' });
        const component = await client.render.component<{ title: string }>(async () => ({ default: () => null }), { format: 'pdf', props: { title: 'Plan' } });

        expect(file).toEqual({ ok: true, value: { data: new TextEncoder().encode('%PDF-file'), mime: 'application/pdf' } });
        expect(component).toMatchObject({ ok: true, value: { mime: 'application/pdf' } });
        expect(asked).toEqual([{ title: 'Plan' }]);
        expect(await client.render.file('notes.txt', { format: 'pdf' })).toMatchObject({ ok: false, error: { code: 'unsupported' } });
    });
});
