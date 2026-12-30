import { afterAll, afterEach, beforeAll } from 'bun:test';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ExtensionMessageEventSchema } from '@ruimte/contracts';
import { serverContract, ID } from '../../../../extensions/poc/contract/contract/server.ts';
import { serverActions } from '../actions/server-actions-test-helpers.ts';
import { markDrawnChat } from '../projects/drawn-chat.ts';
import { NO_MACHINE } from '../testing/extensions.ts';
import { agentHostFixture, type CanvasFixture } from '../tools/agent-host-fixture-test-helpers.ts';
import { extensionChatStarter } from './extension-chat.ts';
import { ExtensionHost, NODE_FILES } from './extension-host.ts';
import { runMachineAction } from './machine-actions.ts';
import { packExtension } from './pack.ts';
import { extensionFailureOf } from './refusal.ts';
import { ExtensionStore } from './store.ts';

const PROBE = join(import.meta.dir, '..', '..', '..', '..', 'extensions', 'poc', 'contract');
const root = mkdtempSync(join(process.env.RUIMTE_INTEGRATION_FIXTURE_ROOT ?? tmpdir(), 'ruimte-extension-contract-'));
const hosts: ExtensionHost[] = [];
let worlds = 0;
let machine: CanvasFixture;

/*
 * One project behind every world, for the machine's own chat start to write in. No daemon: a boot flushes many files,
 * which a busy disk makes take seconds, and `extension-chat.test.ts` holds the start against a whole daemon.
 */
beforeAll(async () => {
    machine = await agentHostFixture();
});

afterEach(() => hosts.splice(0).forEach((host) => host.stopAll()));
afterAll(async () => {
    await machine.dispose();
    rmSync(root, { recursive: true, force: true });
});

/* The machine's own host with `poc.contract` packed under these permissions, in a process of its own. */
serverContract(async (permissions) => {
    worlds += 1;

    const folder = join(root, `probe-${worlds}`);
    const manifest = JSON.parse(readFileSync(join(PROBE, 'manifest.json'), 'utf8')) as object;

    cpSync(join(PROBE, 'server'), join(folder, 'server'), { recursive: true });
    writeFileSync(join(folder, 'manifest.json'), JSON.stringify({ ...manifest, permissions }));

    const store = new ExtensionStore(join(root, `home-${worlds}`));
    const appends: Promise<void>[] = [];
    const host = new ExtensionHost({
        ...NO_MACHINE,
        store,
        files: {
            ...NODE_FILES,
            append: (file, text) => {
                const append = NODE_FILES.append(file, text);

                appends.push(append);

                return append;
            }
        },
        asks: () => ({ 'chats.send': async () => undefined }),
        startChat: extensionChatStarter({
            host: machine.host(),
            actions: serverActions,
            folderOf: (id) => machine.store.index.folderOf(id),
            projectOfFolder: (folder) => machine.store.index.projectOfFolder(folder),
            markDrawn: (id, viewId, extensionId) => markDrawnChat(machine.store, id, viewId, extensionId)
        }),
        runAction: (_id, _projectId, action, input) =>
            runMachineAction(
                action,
                input,
                async (name, given) => {
                    if (name !== 'launch.start') {
                        throw new Error(`No ${name} here`);
                    }

                    const { launch } = given as { launch: string };

                    return { launchId: launch, name: launch } as never;
                },
                async () => {
                    throw new Error('No Output here');
                }
            )
    });
    const { path } = await packExtension(folder);
    const emitted: { name: string; payload?: unknown }[] = [];

    // As a client hears it: the event crosses as JSON and is read by its schema.
    host.subscribe(`contract-${worlds}`, ({ event, payload }) => {
        if (event === 'extension.message') {
            const { name, payload: said } = ExtensionMessageEventSchema.parse(JSON.parse(JSON.stringify(payload)));

            emitted.push(said === undefined ? { name } : { name, payload: said });
        }
    });
    hosts.push(host);
    await host.install(readFileSync(path).toString('base64'));

    const call = async (method: string, ...args: unknown[]) => {
        try {
            return { ok: true as const, value: await host.call(ID, method, args) };
        } catch (e) {
            const { code, message } = extensionFailureOf(e);

            return { ok: false as const, error: { code: code === 'invalid-input' ? 'failed' : code, message } };
        }
    };

    return {
        project: machine.projectId,
        call,
        fire: (name, payload) => host.forwardEvent(name, payload),
        async tool(id, input, caller) {
            // A tool is listed once its process said so, which it does as it starts.
            await call('heard');

            return host.runAgentTool(`${ID}/${id}`, input, { caller });
        },
        emitted: async () => emitted,
        logs: async () => {
            // The host answers a call without waiting for what it logged.
            await Promise.all(appends);

            return readFileSync(store.logFile(ID), 'utf8')
                .split('\n')
                .filter((line) => line !== '');
        }
    };
});
