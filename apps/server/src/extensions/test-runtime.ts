/*
 * What `ruimte extension test` preloads into `bun test`: the modules Ruimte supplies at run time, since npm only has
 * their types. It is bundled into `generated/test-runtime.js`, which the CLI carries as text, so a test runs `server/`
 * on the same API and policy as the machine. Each module is held to its public types.
 */
import { plugin } from 'bun';
import { afterAll, afterEach } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ExtensionError } from '@ruimte/contracts/extension-client';
import { proposedModuleRefusal } from '@ruimte/contracts/extension-providers';
import type * as PublicServer from '../../../../packages/extension/server';
import type * as PublicTesting from '../../../../packages/extension/testing';
import { restoreTime } from './test-clock.ts';
import { unmountAll } from './test-dom.ts';
import { client, createTestHost } from './test-hosts.ts';
import { agentsUiModule, chartsModule, uiModule } from './test-react.ts';
import { createTestServer, currentServer, refusal, removeTestFolders } from './test-server.ts';

type Server = typeof PublicServer;

/* A module that is a proposed part, refused as the pack refuses it unless `manifest.json` of the extension under test names it. */
function proposedModule(module: string, load: () => Record<string, unknown>): Record<string, unknown> {
    let proposed: string[] = [];

    try {
        proposed = (JSON.parse(readFileSync(join(process.cwd(), 'manifest.json'), 'utf8')) as { proposed?: string[] }).proposed ?? [];
    } catch {
        // Without a manifest the test names nothing under `proposed`.
    }

    const refused = proposedModuleRefusal({ proposed }, module);

    if (refused !== null) {
        throw new Error(refused);
    }

    return load();
}

/* A function of `@ruimte/extension/server`, which an extension imports once, calling the test server of the moment. */
function through<Name extends keyof Server>(name: Name): Server[Name] {
    return ((...args: unknown[]) => (currentServer()[name] as (...values: unknown[]) => unknown)(...args)) as Server[Name];
}

/* An object of it, the same way. */
function forwarded<Name extends keyof Server>(name: Name): Server[Name] {
    return new Proxy({} as Server[Name] & object, {
        get: (_target, key) => {
            const target = currentServer()[name] as object;
            const value: unknown = Reflect.get(target, key);

            return typeof value === 'function' ? value.bind(target) : value;
        }
    });
}

const server = {
    defineServer: through('defineServer'),
    onEvent: through('onEvent'),
    emit: through('emit'),
    serverEvents: through('serverEvents'),
    onDispose: through('onDispose'),
    defineNodeContext: through('defineNodeContext'),
    defineAgentTool: through('defineAgentTool'),
    schedule: through('schedule'),
    defineTerminalProfile: through('defineTerminalProfile'),
    defineLaunchSource: through('defineLaunchSource'),
    defineProblemSource: through('defineProblemSource'),
    defineMachineSource: through('defineMachineSource'),
    defineNotificationChannel: through('defineNotificationChannel'),
    defineUiSource: through('defineUiSource'),
    defineReference: through('defineReference'),
    defineSlashCommand: through('defineSlashCommand'),
    defineAgentProvider: through('defineAgentProvider'),
    projects: forwarded('projects'),
    inProject: through('inProject'),
    storage: forwarded('storage'),
    secrets: forwarded('secrets'),
    machine: forwarded('machine'),
    languageServers: forwarded('languageServers'),
    log: forwarded('log'),
    settings: forwarded('settings'),
    callerProject: through('callerProject'),
    unwrap: through('unwrap'),
    ExtensionError
} satisfies Server;

const testing = { createTestHost, createTestServer, refusal } satisfies typeof PublicTesting;

// What a test drew leaves the page with it.
afterEach(unmountAll);
afterEach(restoreTime);
afterAll(removeTestFolders);

plugin({
    name: 'ruimte-extension-fakes',
    setup(build) {
        build.module('@ruimte/extension/client', () => ({ exports: client, loader: 'object' }));
        build.module('@ruimte/extension/server', () => ({ exports: server, loader: 'object' }));
        build.module('@ruimte/extension/testing', () => ({ exports: testing, loader: 'object' }));
        // What a pack hands an extension in Ruimte, loaded only when a test imports it.
        build.module('@ruimte/extension/ui', () => ({ exports: uiModule(), loader: 'object' }));
        build.module('@ruimte/extension/charts', () => ({ exports: proposedModule('@ruimte/extension/charts', chartsModule), loader: 'object' }));
        build.module('@ruimte/extension/agents-ui', () => ({ exports: proposedModule('@ruimte/extension/agents-ui', agentsUiModule), loader: 'object' }));
    }
});
