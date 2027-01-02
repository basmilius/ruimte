/*
 * What runs inside an extension's own process, ahead of its `server/index.js`: the API of `server-api.ts` over pipes
 * and files. It is bundled into `generated/server-runtime.js`, which the daemon carries as text and writes beside the
 * extension's data, so a compiled daemon can run it. It speaks one JSON line per message over stdin and stdout, so the
 * extension's `console.log` goes to stderr.
 */
import { Console } from 'node:console';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type * as PublicServer from '../../../../packages/extension/server';
import {
    callHandler,
    createServerApi,
    ownValue,
    parseKeyValues,
    thrownFailure,
    type KeyValues,
    type LaunchSourceMethod,
    type MachineSourceAsk,
    type ReferenceAsk,
    type StoredValues
} from './server-api.ts';
import { cancelledAsk } from './server-project.ts';

type Result<Value> = PublicServer.Result<Value>;

const PRINTING_METHODS = [
    'log',
    'info',
    'debug',
    'dir',
    'dirxml',
    'table',
    'count',
    'countReset',
    'group',
    'groupCollapsed',
    'groupEnd',
    'time',
    'timeLog',
    'timeEnd',
    'trace',
    'assert'
] as const;

const [entry, dataFolder] = process.argv.slice(2);

if (entry === undefined || dataFolder === undefined) {
    throw new Error('Expected the extension entry and its data folder');
}

const folder = dataFolder;
const protocol = process.stdout.write.bind(process.stdout);

function send(message: object): void {
    protocol(`${JSON.stringify(message)}\n`);
}

// Every way the extension's own code prints goes to stderr, so stdout carries only messages.
const toStderr = new Console({ stdout: process.stderr, stderr: process.stderr });

for (const name of PRINTING_METHODS) {
    console[name] = toStderr[name].bind(toStderr) as never;
}

process.stdout.write = process.stderr.write.bind(process.stderr) as typeof process.stdout.write;

const asked = new Map<number, { resolve(value: Result<unknown>): void; reject(error: Error): void }>();
let nextAsk = 1;

function ask(method: string, args: unknown[], signal?: AbortSignal): Promise<Result<unknown>> {
    const id = nextAsk;

    nextAsk += 1;

    if (signal?.aborted === true) {
        return Promise.resolve(cancelledAsk());
    }

    return new Promise((resolve, reject) => {
        const abandon = (): void => {
            asked.delete(id);
            send({ type: 'abandon', id });
            resolve(cancelledAsk());
        };

        signal?.addEventListener('abort', abandon, { once: true });
        asked.set(id, {
            resolve: (value) => {
                signal?.removeEventListener('abort', abandon);
                resolve(value);
            },
            reject: (error) => {
                signal?.removeEventListener('abort', abandon);
                reject(error);
            }
        });
        send({ type: 'ask', id, method, args });
    });
}

/* Only a file that is not there is empty: a write over one that could not be read would keep the new key and lose every other. */
function jsonFile(name: string): Record<string, unknown> {
    let text: string;

    try {
        text = readFileSync(join(folder, name), 'utf8');
    } catch (e) {
        if ((e as { code?: unknown }).code === 'ENOENT') {
            return {};
        }

        throw e;
    }

    const values = parseKeyValues(text);

    if (values === null) {
        throw new Error(`${name} is damaged, so nothing is read or written until it is fixed or removed`);
    }

    return values;
}

/* Through a file of its own and a rename, so a read never meets half of it. */
function writeJsonFile(name: string, value: object): void {
    const file = join(folder, name);
    const temporary = `${file}.${process.pid}.tmp`;

    mkdirSync(folder, { recursive: true });
    writeFileSync(temporary, JSON.stringify(value), { mode: 0o600 });
    renameSync(temporary, file);
}

/* A file that cannot be read or written answers `failed` with the reason, as a refusal of the daemon would. */
async function fileResult<Value>(run: () => Value): Promise<Result<Value>> {
    try {
        return { ok: true, value: run() };
    } catch (e) {
        return { ok: false, error: { code: 'failed', message: e instanceof Error ? e.message : String(e) } };
    }
}

/* Only this process writes `secrets.json`, and each write is whole before the next begins. */
function secretValues(): KeyValues {
    const name = 'secrets.json';

    return {
        get: (key) => fileResult(() => ownValue(jsonFile(name), key)),
        set: (key, value) => fileResult(() => writeJsonFile(name, { ...jsonFile(name), [key]: value })),
        delete: (key) =>
            fileResult(() => {
                const { [key]: _gone, ...rest } = jsonFile(name);

                writeJsonFile(name, rest);
            })
    };
}

/* `storage.json` is the daemon's, which a client's `useStorage` writes too, so every change waits in its one queue there. */
function storageValues(): StoredValues {
    const done = async (method: string, args: unknown[]): Promise<Result<void>> => {
        const answer = await ask(method, args);

        return answer.ok ? { ok: true, value: undefined } : answer;
    };

    return {
        // In an object, since a value that is not there crosses the pipe as nothing at all.
        async get(key) {
            const answer = await ask('storage.get', [key]);

            return answer.ok ? { ok: true, value: (answer.value as { value?: unknown }).value } : answer;
        },
        set: (key, value) => done('storage.set', [key, value]),
        delete: (key) => done('storage.delete', [key]),
        keys: async () => (await ask('storage.keys', [])) as Result<string[]>
    };
}

const core = createServerApi({
    dataFolder: folder,
    platform: process.platform,
    permissions: new Set<string>(JSON.parse(process.env.RUIMTE_EXTENSION_PERMISSIONS ?? '[]') as string[]),
    provides: { id: process.env.RUIMTE_EXTENSION_ID ?? '', ...(JSON.parse(process.env.RUIMTE_EXTENSION_PROVIDES ?? '{}') as object) },
    proposedAllowed: process.env.RUIMTE_EXTENSION_PROPOSED === '1',
    ask,
    clock: { every: (ms, run) => void setInterval(run, ms) },
    send,
    storage: storageValues(),
    secrets: secretValues(),
    log: {
        info: (message) => console.error(message),
        error: (message, error) => console.error(message, error ?? '')
    }
});

(globalThis as Record<string, unknown>).__ruimteExtension = {
    for: () => ({ server: core.server })
};

// A stop is one SIGTERM, with a SIGKILL from the daemon after its wait, so the listeners get that long.
process.once('SIGTERM', () => {
    void core.dispose().finally(() => process.exit(0));
});

const { promise: loaded, resolve: resolveLoaded } = Promise.withResolvers<Readonly<Record<string, unknown>>>();

async function answer(id: number, run: () => unknown): Promise<void> {
    try {
        send({ type: 'result', id, result: (await run()) ?? null });
    } catch (e) {
        const { code, text } = thrownFailure(e);

        // The machine finds the words of it, in the language of whoever asked.
        send({ type: 'result', id, error: text, code });
    }
}

interface Incoming {
    type: string;
    id: number;
    method: string;
    args: unknown[];
    // The project a call came from, as the machine knows it.
    caller: PublicServer.ProjectInfo | null;
    name: string;
    payload: unknown;
    key: string;
    node: PublicServer.ExtensionNode;
    project: PublicServer.ProjectInfo;
    context: PublicServer.AgentToolContext;
    profile: string;
    source: string;
    channel: string;
    watch: number;
    paths?: string[] | null;
    run: number;
    text: string;
    input: unknown;
    // The daemon answers under a code of `ExtensionErrorCode`, or `invalid-input` for an argument of the wrong shape.
    result?: unknown;
    error?: string;
    code?: PublicServer.ExtensionErrorCode | 'invalid-input';
}

function handle(message: Incoming): void {
    if (message.type === 'answer') {
        const waiting = asked.get(message.id);
        const { result, error, code = 'failed' } = message;

        asked.delete(message.id);

        if (error === undefined) {
            waiting?.resolve({ ok: true, value: result });
        } else if (code === 'invalid-input') {
            waiting?.reject(new TypeError(error));
        } else {
            waiting?.resolve({ ok: false, error: { code, message: error } });
        }
    } else if (message.type === 'call') {
        void answer(message.id, async () => callHandler(await loaded, message.method, message.args, message.caller));
    } else if (message.type === 'event') {
        core.deliver(message.name, message.payload);
    } else if (message.type === 'tool') {
        void answer(message.id, async () => {
            await loaded;

            return core.runTool(message.method, message.payload, message.context);
        });
    } else if (message.type === 'profile') {
        void answer(message.id, async () => {
            await loaded;

            return core.askProfile(message.profile, message.method as 'available' | 'spawn', message.input);
        });
    } else if (message.type === 'launchSource') {
        void answer(message.id, async () => {
            await loaded;

            return core.askLaunchSource(message.source, message.method as LaunchSourceMethod, message.input as PublicServer.ProjectInfo);
        });
    } else if (message.type === 'machineSource') {
        void answer(message.id, async () => {
            await loaded;

            return core.askMachineSource(message.source, message.method as 'list' | 'start', message.input as MachineSourceAsk);
        });
    } else if (message.type === 'notificationChannel') {
        void answer(message.id, async () => {
            await loaded;

            return core.deliverNotification(message.channel, message.input as PublicServer.Notification);
        });
    } else if (message.type === 'uiSource') {
        void answer(message.id, async () => {
            await loaded;

            const { args, project } = message.input as { args: Record<string, PublicServer.Json>; project: PublicServer.ProjectInfo };

            return core.readUiSource(message.source, args, project);
        });
    } else if (message.type === 'reference') {
        void answer(message.id, async () => {
            await loaded;

            return core.askReference(message.source, message.method as 'list' | 'read', message.input as ReferenceAsk);
        });
    } else if (message.type === 'slashCommand') {
        void answer(message.id, async () => {
            await loaded;

            const { args, project } = message.input as { args: string; project: PublicServer.ProjectInfo };

            return core.expandCommand(message.source, args, project);
        });
    } else if (message.type === 'machineAbort') {
        // Behind the same wait as the start it stops, so a stop that came in with its ask still finds it.
        void loaded.then(() => core.abortMachineStart(message.run));
    } else if (message.type === 'fileChanged') {
        core.fileChanged(message.watch, message.paths ?? null);
    } else if (message.type === 'agentPiece') {
        core.agentPiece(message.run, message.text);
    } else if (message.type === 'storageChanged') {
        core.storageChanged(message.key);
    } else if (message.type === 'nodeContext') {
        void answer(message.id, async () => {
            await loaded;

            return core.readNodeContext(message.node, message.project);
        });
    }
}

let buffered = '';
let resting = false;

/* Hands on each line in the order it came. */
function readLines(): void {
    for (let end = buffered.indexOf('\n'); end >= 0 && !resting; end = buffered.indexOf('\n')) {
        const message = JSON.parse(buffered.slice(0, end)) as Incoming;

        buffered = buffered.slice(end + 1);

        // What follows an answer may build on it, as the end of a terminal does on its id, so whoever waited for it goes first.
        if (message.type === 'answer') {
            resting = true;
            setImmediate(() => {
                resting = false;
                readLines();
            });
        }

        handle(message);
    }
}

// Before the module loads, so a top-level `await` of something the daemon answers gets its answer.
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk: string) => {
    buffered += chunk;
    readLines();
});

const module = (await import(entry)) as { default?: Record<string, unknown> };

resolveLoaded(module.default ?? {});
send({ type: 'ready' });
