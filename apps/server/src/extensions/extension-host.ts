import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { ToolRefusal } from '@adecore/agents/context';
import { systemClock, type Clock } from '@adecore/agents/coordination';
import { isNotFound } from '@adecore/utils/errors';
import {
    allowsProposed,
    ANSWER_TIMEOUT_MS,
    compareExtensions,
    EXTENSION_API_VERSION,
    providedIds,
    extensionRunRefusal,
    extensionPointOf,
    extensionPointRefusal,
    isExtensionErrorCode,
    wireManifest,
    type ExtensionInfo,
    type ExtensionManifest,
    type ExtensionPlace,
    type ExtensionStatus,
    type ExtensionComposerCommand,
    type ExtensionComposerReference,
    type ExtensionTerminalProfile,
    type LaunchSourceFailure,
    type Translations
} from '@ruimte/contracts';
import { textInLanguage } from '@ruimte/contracts/extension-client';
import { storedTextProblem, storedValueProblem } from '@ruimte/contracts/extension-storage';
import { z } from 'zod';
import type { ExtensionNode } from '../../../../packages/extension/project';
import { bestEffort } from '../best-effort.ts';
import { ClientSinks } from '../client-sinks.ts';
import { errorText } from '../error-text.ts';
import { bunRuntime } from '../language/runtime.ts';
import type { SessionSink } from '../wire.ts';
import type { ExtensionGrant, ProjectCallMachine, ServerCaller } from './calls/call.ts';
import { clientFilesOf } from './client-files.ts';
import { ExtensionCrashes, MAX_CRASHES } from './crashes.ts';
import {
    agentProviderDescribed,
    candidatesListed,
    composerTextRead,
    launchesListed,
    machineStartDescribed,
    referenceItemsListed,
    SpawnDescriptionSchema,
    uiAnswerRead,
    uiSourceDescribed,
    type AgentProviderDescription,
    type LaunchDescription,
    type MachineCandidateDescription,
    type MachineStartDescription,
    type SpawnDescription,
    type UiSourceDescription
} from './descriptions.ts';
// Bun hands over the file's text, so a compiled daemon carries it.
import runtimeSource from './generated/server-runtime.js' with { type: 'text' };
import { askRefusal, eventRefusal, missingPermission, permissionsOf, startsWithMachine, STORAGE_ASKS, terminalProfileRefusal } from './policy.ts';
import { ExtensionProjectCalls } from './project-calls.ts';
import { extensionProvenance } from './provenance.ts';
import { ExtensionRefusal, extensionFailureOf, refuse } from './refusal.ts';
import { ownValue, parseKeyValues } from './server-api.ts';
import { isDamaged, manifestOfPack, type DamagedExtension, type ExtensionStore, type StoredExtension } from './store.ts';
import { COMMAND_DESCRIPTION_LENGTH, readLocales, TITLE_LENGTH, toldIn, type Locales } from './words.ts';

// How long a list waits for one extension. A person waits on the list, and what the others answered is in it already.
const LIST_TIMEOUT_MS = 10_000;
// `available` is asked while a menu opens, and a profile that does not answer shows.
const SHOWS_TIMEOUT_MS = 2_000;
// What a failure is called whose error is no text at all.
const UNWORDED_FAILURE = 'The failure';
// How much of what a launch source said goes to every client; its log has the rest.
const SAID_LENGTH = 300;
const NOTIFICATION_TITLE_LENGTH = 100;
const NOTIFICATION_BODY_LENGTH = 300;
const KILL_AFTER_MS = 5_000;
const RUNTIME_FILE = 'runtime.js';

// Why an ask stopped when the extension let go of it, apart from a stop of the process, which still says why in the log.
const ABANDONED = new Error('The extension let go of the ask');

const ProtocolMessageSchema = z.discriminatedUnion('type', [
    z.object({ type: z.literal('ask'), id: z.number(), method: z.string(), args: z.array(z.unknown()) }),
    z.object({ type: z.literal('abandon'), id: z.number() }),
    z.object({ type: z.literal('tool'), name: z.string(), description: z.string(), parameters: z.unknown().optional() }),
    z.object({ type: z.literal('ready') }),
    z.object({ type: z.literal('subscribe'), name: z.string() }),
    z.object({ type: z.literal('unsubscribe'), name: z.string() }),
    z.object({ type: z.literal('profile'), id: z.string(), title: z.unknown(), icon: z.string().max(60).optional().catch(undefined), available: z.boolean() }),
    z.object({ type: z.literal('launchSource'), id: z.string(), title: z.unknown(), watches: z.boolean() }),
    z.object({ type: z.literal('launchesChanged'), source: z.string(), projectId: z.string() }),
    z.object({ type: z.literal('problemSource'), id: z.string(), title: z.unknown() }),
    z.object({ type: z.literal('machineSource'), id: z.string(), title: z.unknown() }),
    z.object({ type: z.literal('machineReport'), run: z.number(), line: z.string() }),
    z.object({ type: z.literal('notificationChannel'), id: z.string(), title: z.unknown() }),
    z.object({ type: z.literal('reference'), id: z.string(), title: z.unknown() }),
    z.object({ type: z.literal('slashCommand'), name: z.string(), description: z.unknown() }),
    z.object({ type: z.literal('uiSource'), id: z.string(), description: z.unknown(), parameters: z.unknown().optional() }),
    z.object({ type: z.literal('agentProvider'), id: z.string(), description: z.unknown() }),
    z.object({ type: z.literal('emit'), name: z.string(), payload: z.unknown().optional() }),
    z.object({ type: z.literal('result'), id: z.number(), result: z.unknown().optional(), error: z.unknown().optional(), code: z.string().optional() })
]);
type ProtocolMessage = z.infer<typeof ProtocolMessageSchema>;

function protocolMessage(line: string): ProtocolMessage | null {
    let value: unknown;

    try {
        value = JSON.parse(line);
    } catch {
        return null;
    }

    const parsed = ProtocolMessageSchema.safeParse(value);

    return parsed.success ? parsed.data : null;
}

/*
 * A row for one whose files cannot be read: off, with nothing to load, and named only by its id. A client from before
 * `error` shows it as turned off, which it is, and can still remove it.
 */
function damagedInfo({ id, error }: DamagedExtension): ExtensionInfo {
    return {
        ...wireManifest({ id, name: id, version: '0.0.0', api: EXTENSION_API_VERSION }),
        hash: 'damaged',
        enabled: false,
        hasServer: false,
        hasClient: false,
        status: 'disabled',
        error
    };
}

/*
 * Whether a process is told of an opening or a close of a project: each once, and no close of one it never heard of while it
 * follows the openings. Any other event always goes.
 */
function noted(running: Running, name: string, payload: unknown): boolean {
    if (name !== 'project.opened' && name !== 'project.closed') {
        return true;
    }

    const { id } = (payload as { project: { id: string } }).project;
    const last = running.projects.get(id);
    const next = name === 'project.opened' ? 'open' : 'closed';

    running.projects.set(id, next);

    return next === 'open' ? last !== 'open' : last === 'open' || !running.subscriptions.has('project.opened');
}

function stopped(): ExtensionRefusal {
    return new ExtensionRefusal('unavailable', 'The extension stopped');
}

interface Pending {
    resolve(value: unknown): void;
    reject(error: Error): void;
    timer: ReturnType<typeof setTimeout>;
    language: string;
}

interface Running {
    // Its number among the processes this host started, which tells what it asked from what a process before it did.
    process: number;
    child: ChildProcessWithoutNullStreams;
    startedAt: number;
    ready: Promise<void>;
    failStart(reason: Error): void;
    pending: Map<number, Pending>;
    permissions: ReadonlySet<string>;
    // The manifest it started with, and whether a proposed part works for where it came from.
    manifest: ExtensionManifest;
    proposedAllowed: boolean;
    // The words of its `locales/`, which every title it defines is read in.
    locales: Locales;
    // The terminal profiles its module defined, by id.
    profiles: Map<string, DefinedProfile>;
    // The launch sources and problem sources its module defined, by id.
    launchSources: Map<string, Titled & { watches: boolean }>;
    problemSources: Map<string, { title: string }>;
    machineSources: Map<string, Titled>;
    // Who reads the lines a machine source reports while it describes a start, by the number it was asked under.
    machineReports: Map<number, (line: string) => void>;
    notificationChannels: Map<string, Titled>;
    uiSources: Map<string, UiSourceDescription>;
    // The agents its module described for the machine to start, by id.
    agentProviders: Map<string, AgentProviderDescription>;
    // What its module offers after `#` and `/` in a chat, by id and by name.
    references: Map<string, Titled>;
    slashCommands: Map<string, { description: string; descriptions?: Translations }>;
    subscriptions: Set<string>;
    // What the process was last told of a project, so it hears of each opening once.
    projects: Map<string, 'open' | 'closed'>;
    // What lets go of an ask under way once the extension abandons it, by the number it asked under.
    asks: Map<number, AbortController>;
    nextCall: number;
    buffered: string;
    stopping: boolean;
    // Settles once the process is gone, which a kill only asks for.
    ended: Promise<void>;
}

function watchNameOf({ process }: Running, watch: number): string {
    return `${process}:${watch}`;
}

interface Starting {
    promise: Promise<Running>;
    // Set by a stop that comes before the process is there, so the start ends without one.
    attempt: { cancelled: boolean };
}

/* What a person calls a thing an extension defined, in English and in the other languages of its `locales/`. */
interface Titled {
    title: string;
    titles?: Translations;
}

interface DefinedProfile extends Titled {
    icon?: string | undefined;
    // Whether it has a say in which project it shows in.
    available: boolean;
}

/* A project as a provider of an extension is asked about it. */
export interface ExtensionProject {
    id: string;
    name: string;
    folder: string;
}

/* A notification channel as Settings lists it, before a person's own switch is added. */
export interface ListedChannel extends Titled {
    extension: string;
    id: string;
}

/* What a provider goes by while its `server/` did not run yet: the name of its extension, with its id where there are more. */
function unnamed(extension: string, id: string, ids: readonly string[]): string {
    return ids.length === 1 ? extension : `${extension}: ${id}`.slice(0, TITLE_LENGTH);
}

/* Why a source listed nothing while its process runs. A refusal with words of its own came from the source; one without is the machine's wait that ended. */
function whyMissing(e: unknown): Pick<LaunchSourceFailure, 'reason' | 'said'> {
    if (!(e instanceof ExtensionRefusal)) {
        return { reason: 'failed' };
    }

    if (e.said === undefined || e.said.title === UNWORDED_FAILURE) {
        return { reason: e.code === 'timeout' ? 'timeout' : 'failed' };
    }

    const { title, titles = {} } = e.said;
    const cut = Object.entries(titles).map(([language, text]) => [language, text.slice(0, SAID_LENGTH)]);

    return { reason: 'failed', said: { title: title.slice(0, SAID_LENGTH), ...(cut.length === 0 ? {} : { titles: Object.fromEntries(cut) }) } };
}

function failureKey({ extension, source = '' }: LaunchSourceFailure): string {
    return `${extension}\n${source}`;
}

export type { SpawnDescription };

/* What one launch source of an extension lists in a project. */
export interface SourceListing extends Titled {
    extension: string;
    source: string;
    // Whether it tells when its list changed, so the machine asks it to.
    watches: boolean;
    launches: LaunchDescription[];
}

/* What the launch sources list in a project, and which of them listed less than they have. */
export interface SourceListings {
    listings: SourceListing[];
    failures: LaunchSourceFailure[];
}

/* What one machine source of an extension lists in a project. */
export interface MachineSourceListing extends Titled {
    extension: string;
    source: string;
    candidates: MachineCandidateDescription[];
}

export interface ExtensionHostOptions {
    store: ExtensionStore;
    // What the calls of `ProjectApi` reach of this machine; without it each of them answers `unavailable`.
    machine?: ProjectCallMachine;
    // Where Ruimte for Linux of this version comes from, for `machine.linuxRuntime`.
    linuxRuntime?: (arch: unknown) => Promise<unknown>;
    // The events a process follows changed, so what the machine watches for them may as well.
    followed?: () => void;
    // A project of this machine as an extension reads it, for the tool an agent calls there; null for one it does not know.
    projectOf?: (projectId: string) => Promise<ExtensionProject | null>;
    // The projects a client has open now, which a process that starts to follow `project.opened` hears first.
    openProjects?: () => Promise<ExtensionProject[]>;
    // A launch source said its list changed, through the `changed` of its `watch`.
    launchesChanged?: (extensionId: string, source: string, projectId: string) => void;
    // What an extension supplies may differ from here on: it was turned on or off, changed, removed, or its process ended by itself.
    providersChanged?: (extensionId: string) => void;
    // The process of an extension runs, and everything its module defined is known.
    started?: (extensionId: string) => void;
    // The process of an extension described an agent for the machine to start.
    agentsDescribed?: (extensionId: string) => void;
    addLanguageServer?: (extensionId: string, server: object) => Promise<void>;
    // Stops what runs of them also when the change cannot be saved, and then rejects.
    removeLanguageServers?: (extensionId: string) => Promise<void>;
    // The extensions that own a saved language server, so one that is gone or turned off loses them at the next start.
    languageServerOwners?: () => readonly string[];
    clock?: Clock;
    spawnProcess?: typeof spawn;
    files?: ExtensionHostFiles;
    // The folders of the checkout that hold Ruimte's own development extensions; none in a compiled daemon.
    developmentRoots?: readonly string[];
}

/* The files a start, a storage write and a log touch, handed in so a test can hold each step. */
export interface ExtensionHostFiles {
    mkdir(folder: string): Promise<unknown>;
    readText(file: string): Promise<string>;
    write(file: string, text: string, mode?: number): Promise<void>;
    rename(from: string, to: string): Promise<void>;
    append(file: string, text: string | Uint8Array): Promise<void>;
}

/* What an author calls the ask by: a call of a project by its own name, which crosses as an argument. */
function askName({ method, args }: { method: string; args: readonly unknown[] }): string {
    return method === 'project' && typeof args[1] === 'string' ? args[1] : method;
}

const NODE_FILES: ExtensionHostFiles = {
    mkdir: (folder) => mkdir(folder, { recursive: true }),
    readText: (file) => readFile(file, 'utf8'),
    write: (file, text, mode) => writeFile(file, text, mode === undefined ? {} : { mode }),
    rename,
    append: (file, text) => appendFile(file, text)
};

/*
 * Runs each extension's `server/` as a process of its own, as the person who runs the machine: a crash
 * stays out of the daemon and its sessions. It starts on the first call, or with the machine for
 * `autostart`, which also starts again a while after a crash. After three crashes within ten minutes it stays down until a
 * person turns it on again (`crashes.ts`).
 *
 * Stopping one is the host's to do, unlike a person's own processes: it started this one and nothing
 * else depends on it.
 */
export class ExtensionHost {
    private readonly running = new Map<string, Running>();
    private readonly starting = new Map<string, Starting>();
    private readonly storageWrites = new Map<string, Promise<unknown>>();
    private readonly crashes: ExtensionCrashes;
    private readonly sinks = new ClientSinks();
    private readonly tools = new Map<string, { description: string; parameters: unknown }>();
    private readonly lifecycles = new Map<string, Promise<void>>();
    // Moves with every stop, so a start that read the store before one knows to read it again.
    private readonly generations = new Map<string, number>();
    private processes = 0;
    // A process that was stopped and has not exited yet, which a new one of the same extension waits for.
    private readonly exiting = new Map<string, Promise<void>>();
    // Extensions whose folder is on its way out, which no storage write may make again.
    private readonly removing = new Set<string>();

    private readonly options: ExtensionHostOptions;
    private readonly files: ExtensionHostFiles;
    private readonly clock: Clock;
    /* The calls of `ProjectApi`, for a client and for `server/`. */
    readonly calls: ExtensionProjectCalls;

    constructor(options: ExtensionHostOptions) {
        this.options = options;
        this.files = options.files ?? NODE_FILES;
        this.clock = options.clock ?? systemClock;
        this.crashes = new ExtensionCrashes(this.clock);
        this.calls = new ExtensionProjectCalls({
            machine: options.machine ?? null,
            grantOf: (id) => this.grantedTo(id),
            now: () => this.clock.now()
        });
    }

    subscribe(clientId: string, sink: SessionSink): () => void {
        return this.sinks.subscribe(clientId, sink);
    }

    private changed(): void {
        this.sinks.emit({ event: 'extension.changed', payload: {} });
    }

    async startAutostarted(): Promise<void> {
        let listed: (StoredExtension | DamagedExtension)[];

        try {
            listed = await this.options.store.list();
        } catch (e) {
            // An index that cannot be read says nothing of what is installed, so every saved language server stays.
            console.warn(`No extension started with the machine: ${errorText(e)}`);

            return;
        }

        // One whose files cannot be read runs nothing, and keeps its saved language servers until a person fixes or removes it.
        const extensions = listed.flatMap((entry) => (isDamaged(entry) ? [] : [entry]));
        const damaged = listed.flatMap((entry) => (isDamaged(entry) ? [entry.id] : []));
        const kept = new Set([...damaged, ...extensions.filter((extension) => extension.enabled).map((extension) => extension.manifest.id)]);

        // Turned off or removed while its language servers could not be taken off the list, or by a Ruimte that kept them.
        for (const owner of new Set(this.options.languageServerOwners?.() ?? [])) {
            if (!kept.has(owner)) {
                await this.dropLanguageServers(owner).catch((e: unknown) => console.warn(errorText(e)));
            }
        }

        for (const extension of extensions) {
            // A tool only exists once its process said so, and an agent cannot ask for what it does not see.
            if (extension.enabled && startsWithMachine(extension.manifest)) {
                await this.runningFor(extension.manifest.id).catch((e: unknown) =>
                    console.warn(`Extension ${extension.manifest.id} did not start: ${errorText(e)}`)
                );
            }
        }
    }

    statusOf(extension: StoredExtension): ExtensionStatus {
        if (!extension.enabled) {
            return 'disabled';
        }
        if (this.crashes.isDown(extension.manifest.id)) {
            return 'crashed';
        }

        return this.running.has(extension.manifest.id) ? 'running' : 'idle';
    }

    async list(): Promise<ExtensionInfo[]> {
        const extensions = await this.options.store.list();

        return extensions.map((extension) => (isDamaged(extension) ? damagedInfo(extension) : this.infoOf(extension)));
    }

    private provenanceOf(extension: StoredExtension) {
        return extensionProvenance(extension, this.options.developmentRoots ?? []);
    }

    /*
     * Why an extension whose files are fine does not run here: it needs a later minor of the API than this machine has,
     * such as after a downgrade, or it names or uses a proposed part and a person installed it. The second is decided on
     * where the machine knows it came from, so a manifest cannot talk its way past it.
     */
    private refusedReason(extension: StoredExtension): string | null {
        return extensionRunRefusal(extension.manifest, this.provenanceOf(extension));
    }

    private infoOf(extension: StoredExtension): ExtensionInfo {
        const refused = this.refusedReason(extension);

        return {
            ...(refused === null ? {} : { refused }),
            ...wireManifest(extension.manifest),
            hash: extension.hash,
            enabled: extension.enabled,
            hasServer: this.options.store.serverEntry(extension) !== null,
            hasClient: existsSync(join(extension.folder, 'client', 'index.js')),
            status: this.statusOf(extension),
            provenance: this.provenanceOf(extension),
            ...(extension.devFolder === undefined ? {} : { devFolder: extension.devFolder, revision: extension.revision ?? 0 })
        };
    }

    /* Calls a method of `defineServer`. `caller` is the project of the client as this machine knows it, never as the call says. */
    async call(id: string, method: string, args: unknown[], caller: ExtensionProject | null = null, language = 'en'): Promise<unknown> {
        const running = await this.runningFor(id);

        return this.send(running, { type: 'call', method, args, caller }, `${id}.${method}`, { language });
    }

    /* What an agent reads of an extension's node along a line. An extension without a reader has nothing to say. */
    async nodeContext(id: string, node: ExtensionNode<unknown>, project: ExtensionProject): Promise<unknown> {
        const running = await this.runningFor(id);

        return this.send(running, { type: 'nodeContext', node, project }, `${id} context`);
    }

    /*
     * Hands an event to every running extension that follows it, whose permission was checked when it asked to. One that
     * tells of something an extension did goes to that one alone, `only`.
     */
    forwardEvent(name: string, payload: unknown, only?: string): void {
        const listeners = [...this.running].filter(([id, running]) => running.subscriptions.has(name) && (only === undefined || id === only));

        if (listeners.length === 0) {
            return;
        }

        const line = `${JSON.stringify({ type: 'event', name, payload })}\n`;

        for (const [, running] of listeners) {
            if (noted(running, name, payload)) {
                running.child.stdin.write(line);
            }
        }
    }

    /* Whether a running extension follows an event, for one the machine only watches while someone does. */
    follows(name: string): boolean {
        return [...this.running.values()].some((running) => running.subscriptions.has(name));
    }

    setEnabled(id: string, enabled: boolean): Promise<void> {
        return this.commit(
            id,
            async (saved) => {
                await this.options.store.setEnabled(id, enabled);
                saved();
                this.crashes.forget(id);
                this.stop(id);

                if (!enabled) {
                    await this.dropLanguageServers(id);
                }
            },
            enabled ? () => this.startAfterChange(id) : undefined
        );
    }

    /*
     * `change` in the lifecycle of `id`, and once it called `saved` the store has it: `after` runs and every client hears
     * of it, also when the cleanup between them failed. That failure is then the answer, so a person hears what stayed.
     */
    private async commit(id: string, change: (saved: () => void) => Promise<void>, after?: () => Promise<void>): Promise<void> {
        let saved = false;
        let failure: { error: unknown } | null = null;

        try {
            await this.lifecycle(id, () => change(() => (saved = true)));
        } catch (e) {
            if (!saved) {
                throw e;
            }

            failure = { error: e };
        }

        if (!saved) {
            return;
        }

        try {
            await after?.();
        } finally {
            this.changed();
            this.options.providersChanged?.(id);
        }

        if (failure !== null) {
            throw failure.error;
        }
    }

    /* Their processes stop either way; a list that could not be saved without them rejects, so a person hears it. */
    private async dropLanguageServers(id: string): Promise<void> {
        try {
            await this.options.removeLanguageServers?.(id);
        } catch (e) {
            throw new ExtensionRefusal('failed', `The language servers of ${id} stopped, but they stay saved: ${errorText(e)}`);
        }
    }

    /*
     * After what runs changed: one that runs with the machine starts again, and so does one with `languageServers.provide`,
     * since its language servers left with the change and only its own process adds them again.
     */
    private async startAfterChange(id: string): Promise<void> {
        const extension = await this.options.store.get(id);

        if (extension === null || !extension.enabled) {
            return;
        }

        if (startsWithMachine(extension.manifest)) {
            await this.runningFor(id);
        } else if (permissionsOf(extension.manifest).has('languageServers.provide')) {
            await this.runningFor(id).catch((e: unknown) => console.warn(`Extension ${id} did not start: ${errorText(e)}`));
        }
    }

    /* A stop, and the language servers of what ran: a new version or the installed one under a dev link may not add them. */
    private async replace(id: string): Promise<void> {
        this.crashes.forget(id);
        this.stop(id);
        await this.dropLanguageServers(id);
    }

    async install(pack: string): Promise<ExtensionInfo> {
        const { id } = manifestOfPack(pack);

        await this.commit(
            id,
            async (saved) => {
                await this.options.store.install(pack);
                saved();
                await this.replace(id);
            },
            () => this.startAfterChange(id)
        );

        return (await this.list()).find((entry) => entry.manifest.id === id) as ExtensionInfo;
    }

    /*
     * Its folder goes only once nothing can write into it again: no process of it, no start on its way, and no storage
     * write, of which none begins while it goes.
     */
    remove(id: string): Promise<void> {
        return this.commit(id, async (saved) => {
            const starting = this.starting.get(id)?.promise;

            this.removing.add(id);

            try {
                this.stop(id);
                await starting?.catch(() => undefined);

                for (let exiting = this.exiting.get(id); exiting !== undefined; exiting = this.exiting.get(id)) {
                    await exiting;
                }

                for (let write = this.storageWrites.get(id); write !== undefined; write = this.storageWrites.get(id)) {
                    await write.catch(() => undefined);
                }

                await this.options.store.remove(id);
                saved();
                this.crashes.forget(id);
                await this.dropLanguageServers(id);
            } finally {
                this.removing.delete(id);
            }
        });
    }

    /*
     * A save in dev: a fresh process over what was just built, and word so a client loads it again. The link and the
     * run it is `owner`'s are one change of the store, so an unlink of another run never comes between them.
     */
    async linked(folder: string, owner?: string, startsOff = false): Promise<string> {
        const { id } = await this.options.store.link(folder, owner, startsOff);

        await this.commit(
            id,
            async (saved) => {
                saved();
                await this.replace(id);
            },
            // As with the machine: one with a clock or a tool does nothing until it runs. Its log says why a build does not start.
            () => this.startAfterChange(id).catch((e: unknown) => console.warn(`Extension ${id} did not start: ${errorText(e)}`))
        );

        return id;
    }

    /*
     * What was installed under the link runs again as it would have without it. With `owner`, only while the link is
     * still that run's: a later `extension dev` of the same extension took it over.
     */
    unlink(id: string, owner?: string): Promise<void> {
        return this.commit(
            id,
            async (saved) => {
                if (await this.options.store.unlink(id, owner)) {
                    saved();
                    await this.replace(id);
                }
            },
            () => this.startAfterChange(id).catch((e: unknown) => console.warn(`Extension ${id} did not start: ${errorText(e)}`))
        );
    }

    /*
     * One change of what an extension runs at a time: turning it on or off, a new version, its removal, and a language server
     * its process adds. A start waits for one under way, so it never reads the store from before the change.
     */
    private lifecycle<Value>(id: string, work: () => Promise<Value>): Promise<Value> {
        const next = (this.lifecycles.get(id) ?? Promise.resolve()).then(work, work);
        const settled = next.then(
            () => undefined,
            () => undefined
        );

        this.lifecycles.set(id, settled);
        void settled.then(() => {
            if (this.lifecycles.get(id) === settled) {
                this.lifecycles.delete(id);
            }
        });

        return next;
    }

    /*
     * The same file `storage` in `server/` writes, so both ends of an extension read one truth. Only a file that is not
     * there is empty: a write over one that could not be read would keep the new key and lose every other.
     */
    private async storageOf(id: string): Promise<{ file: string; values: Record<string, unknown> }> {
        const file = join(this.options.store.dataFolder(id), 'storage.json');
        let text: string;

        try {
            text = await this.files.readText(file);
        } catch (e) {
            if (isNotFound(e)) {
                return { file, values: {} };
            }

            throw new ExtensionRefusal('failed', `The storage of ${id} could not be read: ${errorText(e)}`);
        }

        const values = parseKeyValues(text);

        if (values === null) {
            throw new ExtensionRefusal('failed', `The storage of ${id} is damaged, so nothing is read or written until ${file} is fixed or removed`);
        }

        return { file, values };
    }

    /* After the writes asked for before it, so a read follows what its own side just set. */
    async storageGet(id: string, key: string): Promise<unknown> {
        await bestEffort('storageWrites.get', this.storageWrites.get(id));

        return ownValue((await this.storageOf(id)).values, key);
    }

    /* Every key the file has, whatever its scope; both ends read the ones of theirs with `extensionKeysIn`. */
    async storageKeys(id: string): Promise<string[]> {
        await bestEffort('storageWrites.keys', this.storageWrites.get(id));

        return Object.keys((await this.storageOf(id)).values);
    }

    storageSet(id: string, key: string, value: unknown): Promise<void> {
        return this.changeStorage(id, key, (values) => ({ ...values, [key]: value }));
    }

    storageDelete(id: string, key: string): Promise<void> {
        return this.changeStorage(id, key, ({ [key]: _gone, ...rest }) => rest);
    }

    /*
     * One write per extension at a time, each over what the last one left, so two keys set at once both stay. The only
     * writer of `storage.json`: its process asks here too. Every client and its process hear the key once the file has it,
     * so a window that read it before never keeps, or writes back, an older value.
     */
    private changeStorage(id: string, key: string, change: (values: Record<string, unknown>) => Record<string, unknown>): Promise<void> {
        if (this.removing.has(id)) {
            return Promise.reject(new ExtensionRefusal('unavailable', `${id} is being removed`));
        }

        const write = async (): Promise<void> => {
            const { file, values } = await this.storageOf(id);
            const temporary = `${file}.${process.pid}.tmp`;
            const next = change(values);
            const value = ownValue(next, key);
            const text = JSON.stringify(next);
            // A delete only makes it smaller, so one past the limit gets back under it.
            const problem = value === undefined ? null : (storedValueProblem(value) ?? storedTextProblem(text));

            if (problem !== null) {
                throw new ExtensionRefusal('limit', problem);
            }

            await this.files.mkdir(dirname(file));
            await this.files.write(temporary, text, 0o600);
            await this.files.rename(temporary, file);
            this.sinks.emit({ event: 'extension.storageChanged', payload: value === undefined ? { id, key } : { id, key, value } });
            this.running.get(id)?.child.stdin.write(`${JSON.stringify({ type: 'storageChanged', key })}\n`);
        };
        const next = (this.storageWrites.get(id) ?? Promise.resolve()).then(write, write);

        this.storageWrites.set(id, next);
        void next.then(
            () => this.forgetWrite(id, next),
            () => this.forgetWrite(id, next)
        );

        return next;
    }

    private forgetWrite(id: string, write: Promise<unknown>): void {
        if (this.storageWrites.get(id) === write) {
            this.storageWrites.delete(id);
        }
    }

    /* By extension and then as each defined them, since their processes start in any order. */
    agentTools(): readonly { id: string; description: string; parameters: unknown }[] {
        const placeOf = (tool: { id: string }): ExtensionPlace => {
            const id = tool.id.slice(0, tool.id.indexOf('/'));

            return { id, builtIn: this.options.store.isBuiltIn(id) };
        };

        return [...this.tools.entries()].map(([id, tool]) => ({ id, ...tool })).toSorted((left, right) => compareExtensions(placeOf(left), placeOf(right)));
    }

    /* An agent's call of a tool. It answers in text, as anything an agent reads does. */
    async runAgentTool(tool: string, input: unknown, { caller, projectId }: { caller: string; projectId: string }): Promise<string> {
        const slash = tool.indexOf('/');

        if (slash === -1 || !this.tools.has(tool)) {
            throw new ToolRefusal('no-tool', `No tool ${tool}. tool_list says what there is`);
        }

        const project = await this.options.projectOf?.(projectId);

        if (project === undefined || project === null) {
            throw new ToolRefusal('no-project', `No project ${projectId} on this machine`);
        }

        const id = tool.slice(0, slash);
        const running = await this.runningFor(id);
        const context = { caller: { id: caller }, project };
        const answer = await this.send(running, { type: 'tool', method: tool.slice(slash + 1), payload: input, context }, tool);

        return typeof answer === 'string' ? answer : JSON.stringify(answer);
    }

    /* What a client of an extension in development says. Nothing keeps it for one that is installed. */
    async appendDevLog(id: string, text: string): Promise<void> {
        const extension = await this.options.store.get(id);

        if (extension?.devFolder === undefined) {
            return;
        }

        const file = this.options.store.logFile(id);

        await this.files.mkdir(dirname(file));
        await this.files.append(file, `${text}\n`);
    }

    /* Settles once each process is gone and what it wrote on its way out is on disk. */
    async stopAll(): Promise<void> {
        this.crashes.cancelRestarts();

        for (const id of new Set([...this.running.keys(), ...this.starting.keys()])) {
            this.stop(id);
        }

        await Promise.all(this.exiting.values());
        await Promise.allSettled(this.storageWrites.values());
    }

    private forgetTools(id: string): void {
        for (const tool of this.tools.keys()) {
            if (tool.startsWith(`${id}/`)) {
                this.tools.delete(tool);
            }
        }
    }

    private stop(id: string): void {
        this.generations.set(id, (this.generations.get(id) ?? 0) + 1);
        this.crashes.cancelRestart(id);

        const starting = this.starting.get(id);

        if (starting !== undefined) {
            starting.attempt.cancelled = true;
            this.starting.delete(id);
        }

        const running = this.running.get(id);

        if (running === undefined) {
            return;
        }

        running.stopping = true;
        running.child.kill();

        // One that holds on to SIGTERM would keep every later start of it waiting.
        const forced = setTimeout(() => running.child.kill('SIGKILL'), KILL_AFTER_MS);
        const exiting = running.ended.then(() => {
            clearTimeout(forced);

            if (this.exiting.get(id) === exiting) {
                this.exiting.delete(id);
            }
        });

        forced.unref();
        this.exiting.set(id, exiting);
        this.running.delete(id);
        this.forgetTools(id);
        this.forgetHeld(id);
        this.options.followed?.();
        this.failPending(running, stopped());
    }

    /* What the machine held for a process that is gone: the files it followed and the problems it reported. */
    private forgetHeld(id: string): void {
        this.options.machine?.files().unwatchAll(id);
        this.options.machine?.problems().drop(id);
    }

    private async runningFor(id: string): Promise<Running> {
        const running = this.running.get(id);

        if (running !== undefined) {
            await running.ready;

            return running;
        }

        await this.lifecycles.get(id);

        const generation = this.generations.get(id);
        const extension = await this.options.store.get(id);

        // A stop or a change while the store answered makes what it said old: read it again once the change is done.
        if (this.generations.get(id) !== generation || this.lifecycles.has(id)) {
            return this.runningFor(id);
        }

        if (extension === null) {
            throw new ExtensionRefusal('not-found', `No extension ${id} on this machine`);
        }

        if (!extension.enabled) {
            throw new ExtensionRefusal('unavailable', `${id} is turned off`);
        }

        if (this.crashes.isDown(id)) {
            throw new ExtensionRefusal('unavailable', `${id} crashed ${MAX_CRASHES} times within ten minutes and stays off until a person turns it on again`);
        }

        const refused = this.refusedReason(extension);

        if (refused !== null) {
            throw new ExtensionRefusal('unavailable', refused);
        }

        return this.start(extension);
    }

    /* One process per extension: a second start while the first is on its way waits for that one. */
    private start(extension: StoredExtension): Promise<Running> {
        const { id } = extension.manifest;
        const starting = this.starting.get(id);

        if (starting !== undefined) {
            return starting.promise;
        }

        const running = this.running.get(id);

        if (running !== undefined) {
            return running.ready.then(() => running);
        }

        const attempt = { cancelled: false };
        const promise = this.spawnFor(extension, attempt).finally(() => {
            if (this.starting.get(id)?.attempt === attempt) {
                this.starting.delete(id);
            }
        });

        this.starting.set(id, { promise, attempt });

        return promise;
    }

    private async spawnFor(extension: StoredExtension, attempt: Starting['attempt']): Promise<Running> {
        const { store, spawnProcess = spawn } = this.options;
        const { id } = extension.manifest;
        const entry = store.serverEntry(extension);

        if (entry === null) {
            throw new ExtensionRefusal('not-found', `${id} has no server part`);
        }

        // The last one is gone first, so two never share the data folder or answer as one.
        for (let exiting = this.exiting.get(id); exiting !== undefined; exiting = this.exiting.get(id)) {
            await exiting;
        }

        if (attempt.cancelled) {
            throw stopped();
        }

        const dataFolder = store.dataFolder(id);
        const runtimePath = join(dataFolder, '.runtime', RUNTIME_FILE);

        await this.files.mkdir(dirname(runtimePath));
        await this.files.write(runtimePath, runtimeSource);

        if (attempt.cancelled) {
            throw stopped();
        }

        const runtime = bunRuntime();
        const proposedAllowed = allowsProposed(this.provenanceOf(extension));
        const child = spawnProcess(runtime.command, [...runtime.args, runtimePath, entry, dataFolder], {
            cwd: dataFolder,
            env: {
                ...process.env,
                ...runtime.env,
                RUIMTE_EXTENSION_ID: id,
                RUIMTE_EXTENSION_PERMISSIONS: JSON.stringify([...permissionsOf(extension.manifest)]),
                RUIMTE_EXTENSION_PROVIDES: JSON.stringify({ provides: extension.manifest.provides ?? {}, proposed: extension.manifest.proposed ?? [] }),
                RUIMTE_EXTENSION_PROPOSED: proposedAllowed ? '1' : '0'
            },
            stdio: 'pipe'
        }) as ChildProcessWithoutNullStreams;
        const { promise: ready, resolve: resolveReady, reject: rejectReady } = Promise.withResolvers<void>();
        const { promise: ended, resolve: end } = Promise.withResolvers<void>();
        // One that hangs while it loads would otherwise hold every call to it for good.
        const startTimer = setTimeout(() => this.stop(id), ANSWER_TIMEOUT_MS);
        const markReady = (): void => {
            clearTimeout(startTimer);
            resolveReady();
        };
        const running: Running = {
            process: ++this.processes,
            child,
            startedAt: this.clock.now(),
            ready,
            failStart: (reason) => {
                clearTimeout(startTimer);
                rejectReady(reason);
            },
            pending: new Map(),
            permissions: permissionsOf(extension.manifest),
            manifest: extension.manifest,
            proposedAllowed,
            locales: readLocales(extension.folder, (problem) => this.note(id, problem)),
            profiles: new Map(),
            launchSources: new Map(),
            problemSources: new Map(),
            machineSources: new Map(),
            machineReports: new Map(),
            notificationChannels: new Map(),
            uiSources: new Map(),
            agentProviders: new Map(),
            references: new Map(),
            slashCommands: new Map(),
            subscriptions: new Set(),
            projects: new Map(),
            asks: new Map(),
            nextCall: 1,
            buffered: '',
            stopping: false,
            ended
        };

        // A stop while nobody waits on the start is no failure of anyone's.
        ready.catch(() => undefined);
        this.running.set(id, running);
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', (chunk: string) => this.read(id, running, chunk, markReady));
        child.stderr.on('data', (chunk: Buffer) => {
            void bestEffort('files.append', this.files.append(store.logFile(id), chunk));
        });
        // A pipe that breaks with the process says so here; the exit below is what acts on it.
        child.stdin.on('error', () => undefined);
        // A process that could not start ends with an error and no exit.
        child.on('error', (e) => {
            end();
            this.exited(id, running, new ExtensionRefusal('unavailable', errorText(e)));
        });
        child.on('exit', () => {
            end();
            this.exited(id, running, stopped());
        });
        this.changed();
        await running.ready;

        return running;
    }

    private read(id: string, running: Running, chunk: string, markReady: () => void): void {
        running.buffered += chunk;

        for (let end = running.buffered.indexOf('\n'); end >= 0; end = running.buffered.indexOf('\n')) {
            const line = running.buffered.slice(0, end);

            running.buffered = running.buffered.slice(end + 1);
            this.handle(id, running, line, markReady);
        }
    }

    private handle(id: string, running: Running, line: string, markReady: () => void): void {
        const message = protocolMessage(line);

        // A process that was stopped can still have lines in the pipe; nothing it says counts any more, and of what it asks only its storage.
        if (this.running.get(id) !== running) {
            if (message?.type === 'ask' && running.stopping) {
                void this.answerStopping(id, running, message);
            }

            return;
        }

        // Its own code can still write to stdout around the console, and a line that is no message is only noise.
        if (message === null) {
            void bestEffort('files.append', this.files.append(this.options.store.logFile(id), `${line}\n`));

            return;
        }

        if (message.type === 'ask') {
            const abandon = new AbortController();

            running.asks.set(message.id, abandon);
            void this.answerAsk(id, running, message.method, message.args, abandon.signal).then(
                (result) => {
                    running.asks.delete(message.id);
                    running.child.stdin.write(`${JSON.stringify({ type: 'answer', id: message.id, result: result ?? null })}\n`);
                },
                (e: unknown) => {
                    running.asks.delete(message.id);

                    // The extension let go of it, so nobody reads the failure that caused.
                    if (abandon.signal.reason === ABANDONED) {
                        return;
                    }

                    const { code, message: reason } = extensionFailureOf(e);

                    // A refusal answers as a Result, so the terminal of `extension dev` is where a person still sees it.
                    void bestEffort('files.append', this.files.append(this.options.store.logFile(id), `${askName(message)} answered ${code}: ${reason}\n`));
                    running.child.stdin.write(`${JSON.stringify({ type: 'answer', id: message.id, error: reason, code })}\n`);
                }
            );
        } else if (message.type === 'abandon') {
            running.asks.get(message.id)?.abort(ABANDONED);
        } else if (message.type === 'tool') {
            // The permissions it started with, read at once, so a stop cannot come between and leave the tool listed.
            if (running.permissions.has('tools.provide')) {
                this.tools.set(`${id}/${message.name}`, { description: message.description, parameters: message.parameters });
            }
        } else if (message.type === 'ready') {
            // Loading proves nothing: one that loads and dies on every call would never count three in a row.
            markReady();
            this.options.started?.(id);
        } else if (message.type === 'unsubscribe') {
            running.subscriptions.delete(message.name);
            this.options.followed?.();
        } else if (message.type === 'subscribe') {
            this.followEvent(id, running, message.name);
        } else if (message.type === 'profile') {
            this.defineProfile(id, running, message);
        } else if (message.type === 'launchSource') {
            if (this.mayProvide(id, running, 'defineLaunchSource', message.id)) {
                running.launchSources.set(message.id, { ...this.titled(id, running, message.id, message.title), watches: message.watches });
            }
        } else if (message.type === 'problemSource') {
            if (this.mayProvide(id, running, 'defineProblemSource', message.id)) {
                running.problemSources.set(message.id, { title: this.titled(id, running, message.id, message.title).title });
            }
        } else if (message.type === 'machineSource') {
            if (this.mayProvide(id, running, 'defineMachineSource', message.id)) {
                running.machineSources.set(message.id, this.titled(id, running, message.id, message.title));
            }
        } else if (message.type === 'notificationChannel') {
            if (this.mayProvide(id, running, 'defineNotificationChannel', message.id)) {
                running.notificationChannels.set(message.id, this.titled(id, running, message.id, message.title));
            }
        } else if (message.type === 'reference') {
            if (this.mayProvide(id, running, 'defineReference', message.id)) {
                running.references.set(message.id, this.titled(id, running, message.id, message.title));
            }
        } else if (message.type === 'slashCommand') {
            if (this.mayProvide(id, running, 'defineSlashCommand', message.name)) {
                const { title, titles } = this.titled(id, running, message.name, message.description, COMMAND_DESCRIPTION_LENGTH);

                running.slashCommands.set(message.name, { description: title, ...(titles === undefined ? {} : { descriptions: titles }) });
            }
        } else if (message.type === 'uiSource') {
            if (this.mayProvide(id, running, 'defineUiSource', message.id)) {
                const described = uiSourceDescribed(message.description, message.parameters);

                if (typeof described === 'string') {
                    void bestEffort('files.append', this.files.append(this.options.store.logFile(id), `The UI source ${message.id} ${described}\n`));
                } else {
                    running.uiSources.set(message.id, described);
                }
            }
        } else if (message.type === 'agentProvider') {
            if (this.mayProvide(id, running, 'defineAgentProvider', message.id)) {
                const described = agentProviderDescribed(message.description);

                if (typeof described === 'string') {
                    void bestEffort('files.append', this.files.append(this.options.store.logFile(id), `The agent ${message.id} ${described}\n`));
                } else {
                    running.agentProviders.set(message.id, described);
                    // One that lists its models says what it is a moment after its module loaded, so whoever asked before hears now.
                    this.options.agentsDescribed?.(id);
                }
            }
        } else if (message.type === 'machineReport') {
            running.machineReports.get(message.run)?.(message.line);
        } else if (message.type === 'launchesChanged') {
            if (running.launchSources.has(message.source)) {
                this.options.launchesChanged?.(id, message.source, message.projectId);
            }
        } else if (message.type === 'emit') {
            this.sinks.emit({ event: 'extension.message', payload: { id, name: message.name, payload: message.payload } });
        } else {
            const pending = running.pending.get(message.id);

            if (pending !== undefined) {
                running.pending.delete(message.id);
                clearTimeout(pending.timer);

                if (message.error === undefined) {
                    pending.resolve(message.result);
                } else {
                    const code = message.code !== undefined && isExtensionErrorCode(message.code) ? message.code : 'failed';
                    const said = this.titled(id, running, UNWORDED_FAILURE, message.error, Number.POSITIVE_INFINITY);
                    const refusal = new ExtensionRefusal(code, textInLanguage(said.title, said.titles, pending.language));

                    refusal.said = said;
                    pending.reject(refusal);
                }
            }
        }
    }

    /* A process that starts after a project opened, with the machine or once it is turned on, would never hear of that project otherwise. */
    private async tellOpenProjects(id: string, running: Running): Promise<void> {
        let projects: ExtensionProject[] = [];

        try {
            projects = (await this.options.openProjects?.()) ?? [];
        } catch (e) {
            await bestEffort('files.append', this.files.append(this.options.store.logFile(id), `The open projects were not told: ${errorText(e)}\n`));
        }

        if (this.running.get(id) !== running) {
            return;
        }

        for (const project of projects) {
            // The list was made a moment ago: one that closed since was told as closed, and one that opened again as opened.
            if (!running.projects.has(project.id)) {
                running.projects.set(project.id, 'open');
                running.child.stdin.write(`${JSON.stringify({ type: 'event', name: 'project.opened', payload: { project } })}\n`);
            }
        }
    }

    private followEvent(id: string, running: Running, name: string): void {
        const reason = eventRefusal(name, running.permissions);

        if (reason === null) {
            const first = !running.subscriptions.has(name);

            running.subscriptions.add(name);
            this.options.followed?.();

            if (first && name === 'project.opened') {
                // Its runtime tells a listener that starts later, so it hears of the closing too, under the same permission.
                running.subscriptions.add('project.closed');
                // It heard only of closes until now, and a project may have opened since.
                running.projects.clear();
                void this.tellOpenProjects(id, running);
            }

            return;
        }

        void bestEffort('files.append', this.files.append(this.options.store.logFile(id), `${reason}\n`));
    }

    /* The process's own runtime refuses the same, so this only meets one that speaks the pipe by hand. */
    private mayProvide(id: string, running: Running, define: string, provided: string): boolean {
        const permission = extensionPointOf('server', define)?.point.permission;
        const refused =
            (permission === undefined ? null : missingPermission(id, permission, running.permissions)?.message) ??
            extensionPointRefusal(running.manifest, 'server', define, provided, running.proposedAllowed);

        if (refused === null) {
            return true;
        }

        void bestEffort('files.append', this.files.append(this.options.store.logFile(id), `${refused}\n`));

        return false;
    }

    /* A line in the log of an extension, which `extension dev` prints to its author. */
    private note(id: string, line: string): void {
        void bestEffort('files.append', this.files.append(this.options.store.logFile(id), `${line}\n`));
    }

    private titled(id: string, running: Running, name: string, title: unknown, length = TITLE_LENGTH): Titled {
        const { text, translations } = toldIn(running.locales, title, name, length, (problem) => this.note(id, problem));

        return { title: text, ...(translations === undefined ? {} : { titles: translations }) };
    }

    private defineProfile(id: string, running: Running, profile: { id: string; title?: unknown; icon?: string | undefined; available: boolean }): void {
        if (this.mayProvide(id, running, 'defineTerminalProfile', profile.id)) {
            running.profiles.set(profile.id, { ...this.titled(id, running, profile.id, profile.title), icon: profile.icon, available: profile.available });
        }
    }

    /* The enabled extensions of this machine whose manifest lists something of these kinds, with the ids of each kind in their order. */
    private async suppliers(...kinds: string[]): Promise<{ id: string; name: string; ids: (readonly string[])[] }[]> {
        return (await this.options.store.list()).flatMap((extension) => {
            if (isDamaged(extension) || !extension.enabled || this.refusedReason(extension) !== null || this.options.store.serverEntry(extension) === null) {
                return [];
            }

            const { id, name } = extension.manifest;
            const proposedAllowed = allowsProposed(this.provenanceOf(extension));
            const ids = kinds.map((kind) => providedIds(extension.manifest, kind, proposedAllowed));

            return ids.every((each) => each.length === 0) ? [] : [{ id, name, ids }];
        });
    }

    /*
     * What every extension that supplies one of these kinds lists, each asked at the same time and in its own process,
     * which starts for it. One that does not start or answer in time lists nothing: its log says why, and `missing` hears it.
     */
    private async listedBy<Listing>(
        kinds: string[],
        missed: string,
        list: (id: string, running: Running, ids: (readonly string[])[], name: string) => Promise<Listing[]>,
        missing?: (id: string, name: string, e: unknown) => void
    ): Promise<Listing[]> {
        const listings = await Promise.all(
            (await this.suppliers(...kinds)).map(async ({ id, name, ids }) => {
                const { promise: late, reject } = Promise.withResolvers<never>();
                const timer = setTimeout(() => reject(new ExtensionRefusal('timeout', `${id} did not start in time`)), LIST_TIMEOUT_MS);

                try {
                    const running = await Promise.race([this.runningFor(id), late]);

                    clearTimeout(timer);

                    return await list(id, running, ids, name);
                } catch (e) {
                    this.note(id, `${missed}: ${errorText(e)}`);
                    missing?.(id, name, e);

                    return [];
                } finally {
                    clearTimeout(timer);
                }
            })
        );

        return listings.flat();
    }

    /* One thing of an extension that lists, on its own: a source that throws, hangs or answers another shape leaves the others of its extension alone. */
    private async listOne<Item>(
        id: string,
        running: Running,
        message: { type: string; source: string; input: object },
        what: string,
        read: (answer: unknown, refused: (reason: string) => void) => Item[],
        missing?: (why: Pick<LaunchSourceFailure, 'reason' | 'said'>) => void
    ): Promise<Item[] | null> {
        const label = `${id} ${what} ${message.source}`;

        try {
            const answer = await this.send(running, { ...message, method: 'list' }, label, { timeout: LIST_TIMEOUT_MS });
            const refused: string[] = [];
            const items = read(answer, (reason) => refused.push(`${message.source} ${reason}`));

            await this.logRefused(id, refused);

            if (refused.length > 0) {
                missing?.({ reason: 'unreadable' });
            }

            return items;
        } catch (e) {
            this.note(id, `The ${what} ${message.source} listed nothing: ${errorText(e)}`);
            missing?.(this.running.get(id) === running ? whyMissing(e) : { reason: 'stopped' });

            return null;
        }
    }

    /*
     * What the launch sources of this machine's extensions list in a project. A source is its extension's process, so
     * that starts for the list, as a terminal profile's does for a pick. One that does not start, fails or answers
     * another shape lists nothing; its log says why, and so do the `failures`, which a person reads among the launches.
     */
    async launchSources(project: ExtensionProject): Promise<SourceListings> {
        const failures: LaunchSourceFailure[] = [];
        const listings = await this.listedBy(
            ['launchSources'],
            'Its launches were not listed',
            async (id, running, [ids = []], name) => {
                const listed = await Promise.all(
                    ids.map(async (source): Promise<SourceListing[]> => {
                        const defined = running.launchSources.get(source);

                        if (defined === undefined) {
                            this.note(id, `manifest.json lists the launch source ${source}, which server/ did not define`);
                            failures.push({ extension: id, name, source, reason: 'failed' });

                            return [];
                        }

                        // One that failed is still listed, so the machine hears from its watch when to ask again.
                        const launches = await this.listOne(
                            id,
                            running,
                            { type: 'launchSource', source, input: project },
                            'launch source',
                            launchesListed,
                            (why) => failures.push({ extension: id, name, source, ...why })
                        );

                        return [{ extension: id, source, ...defined, launches: launches ?? [] }];
                    })
                );

                return listed.flat();
            },
            (id, name, e) => failures.push({ extension: id, name, reason: e instanceof ExtensionRefusal && e.code === 'timeout' ? 'timeout' : 'stopped' })
        );

        // Sources answer in any order, and the same failures in another order would read as a change.
        return { listings, failures: failures.toSorted((a, b) => failureKey(a).localeCompare(failureKey(b))) };
    }

    /* Writes why parts of a listing were left out before the listing is answered, so whoever reads the list finds the reasons in the log. */
    private async logRefused(id: string, reasons: readonly string[]): Promise<void> {
        if (reasons.length === 0) {
            return;
        }

        await bestEffort('files.append', this.files.append(this.options.store.logFile(id), `${reasons.join('\n')}\n`));
    }

    /* Has a launch source that runs tell when its list changed in a project, or stop telling. Starts no process for either. */
    async watchLaunchSource(id: string, source: string, project: ExtensionProject, watch: boolean): Promise<void> {
        const running = this.running.get(id);

        if (running?.launchSources.get(source)?.watches !== true) {
            // Nothing tells of changes, and an answer would have the machine wait for word of them.
            if (watch) {
                throw new ExtensionRefusal('unavailable', `${id} does not run, or its launch source ${source} watches nothing`);
            }

            return;
        }

        try {
            await this.send(running, { type: 'launchSource', source, method: watch ? 'watch' : 'unwatch', input: project }, `${id} launch source ${source}`);
        } catch (e) {
            this.note(id, `The launch source ${source} did not ${watch ? 'watch' : 'stop watching'} ${project.name}: ${errorText(e)}`);

            throw e;
        }
    }

    /*
     * The places the machine sources of this machine's extensions list in a project, by the rules of `launchSources`: a
     * source's process starts for the list, and one that fails or answers another shape lists nothing.
     */
    async machineSources(project: ExtensionProject): Promise<MachineSourceListing[]> {
        return this.listedBy(['machineSources'], 'Its machines were not listed', async (id, running, [ids = []]) => {
            const listings = await Promise.all(
                ids.map(async (source): Promise<MachineSourceListing[]> => {
                    const defined = running.machineSources.get(source);

                    if (defined === undefined) {
                        return [];
                    }

                    const candidates = await this.listOne(
                        id,
                        running,
                        { type: 'machineSource', source, input: { project } },
                        'machine source',
                        candidatesListed
                    );

                    return candidates === null ? [] : [{ extension: id, source, ...defined, candidates }];
                })
            );

            return listings.flat();
        });
    }

    /*
     * Asks a machine source what starts a machine in one of its places. `report` hears the lines it says meanwhile, and
     * an aborted `signal` aborts the one the source was handed. The answer is a description only: nothing ran yet.
     */
    async machineStart(
        id: string,
        source: string,
        project: ExtensionProject,
        candidate: MachineCandidateDescription,
        hooks: { report(line: string): void; signal: AbortSignal }
    ): Promise<MachineStartDescription> {
        const running = this.running.get(id);

        if (running?.machineSources.has(source) !== true) {
            throw new ExtensionRefusal('not-found', `${id} supplies no machine source ${source}`);
        }

        // The number its reports and an abort go under, which is the one `send` takes for the ask itself.
        const run = running.nextCall;
        const abort = (): void => void running.child.stdin.write(`${JSON.stringify({ type: 'machineAbort', run })}\n`);

        running.machineReports.set(run, hooks.report);
        hooks.signal.addEventListener('abort', abort);

        try {
            const input = { project, candidate, run };
            const asked = this.send(running, { type: 'machineSource', source, method: 'start', input }, `${id} machine source ${source}`);

            // A stop from before the ask still reaches the source, after the ask it is about.
            if (hooks.signal.aborted) {
                abort();
            }

            return machineStartDescribed(await asked);
        } catch (e) {
            throw e instanceof ExtensionRefusal ? e : new ExtensionRefusal('failed', errorText(e));
        } finally {
            running.machineReports.delete(run);
            hooks.signal.removeEventListener('abort', abort);
        }
    }

    /*
     * The terminal profiles the extensions of this machine supply, from their manifests, so the menu of a new terminal
     * lists one before its `server/` ran. A process that runs is asked whether its profile shows in this project, and
     * names it; one that does not run is not started for a list.
     */
    async terminalProfiles(project: ExtensionProject): Promise<ExtensionTerminalProfile[]> {
        const profiles = (await this.suppliers('terminalProfiles')).flatMap(({ id, name, ids: [ids = []] }) =>
            ids.map(async (profile): Promise<ExtensionTerminalProfile[]> => {
                const running = this.running.get(id);
                const defined = running?.profiles.get(profile);

                if (running !== undefined && defined?.available === true && !(await this.profileShows(id, running, profile, project))) {
                    return [];
                }

                return [
                    {
                        extension: id,
                        id: profile,
                        title: defined?.title ?? unnamed(name, profile, ids),
                        ...(defined?.titles === undefined ? {} : { titles: defined.titles }),
                        ...(defined?.icon === undefined ? {} : { icon: defined.icon })
                    }
                ];
            })
        );

        return (await Promise.all(profiles)).flat();
    }

    /*
     * What the extensions of this machine offer after `#` and `/` in a chat of a project, from their `server/`, so a
     * client that did not load their `client/` offers it too. An extension's process starts for the list, and one that
     * does not start or answer offers nothing, with the reason in its log.
     */
    async composerItems(project: ExtensionProject): Promise<{ references: ExtensionComposerReference[]; commands: ExtensionComposerCommand[] }> {
        const offered = await this.listedBy(
            ['references', 'slashCommands'],
            'What it offers in a chat was not listed',
            async (id, running, [referenceIds = [], commandNames = []]) => {
                const commands = commandNames.flatMap((name): ExtensionComposerCommand[] => {
                    const defined = running.slashCommands.get(name);

                    return defined === undefined ? [] : [{ extension: id, name, ...defined }];
                });
                const references = await Promise.all(
                    referenceIds.map(async (reference): Promise<ExtensionComposerReference[]> => {
                        const defined = running.references.get(reference);

                        if (defined === undefined) {
                            return [];
                        }

                        const items = await this.listOne(
                            id,
                            running,
                            { type: 'reference', source: reference, input: { project } },
                            'reference',
                            referenceItemsListed
                        );

                        return (items ?? []).map((item) => ({ extension: id, reference, ...defined, ...item }));
                    })
                );

                return [{ references: references.flat(), commands }];
            }
        );

        return { references: offered.flatMap((each) => each.references), commands: offered.flatMap((each) => each.commands) };
    }

    /* The text of a thing a reference listed, which goes in the prompt of the person who picked it. */
    async readReference(id: string, reference: string, item: { id: string; name: string }, project: ExtensionProject): Promise<string> {
        const running = await this.composerProcess(id);

        if (!running.references.has(reference)) {
            throw new ExtensionRefusal('not-found', `${id} supplies no reference ${reference}`);
        }

        return this.composerText(running, { type: 'reference', source: reference, method: 'read', input: { project, item } }, `${id} reference ${reference}`);
    }

    /* What a slash command puts in the prompt of the person who typed it. It starts nothing and sends nothing. */
    async expandCommand(id: string, name: string, args: string, project: ExtensionProject): Promise<string> {
        const running = await this.composerProcess(id);

        if (!running.slashCommands.has(name)) {
            throw new ExtensionRefusal('not-found', `${id} supplies no slash command ${name}`);
        }

        return this.composerText(running, { type: 'slashCommand', source: name, input: { args, project } }, `${id} slash command ${name}`);
    }

    /* The process a pick in a chat is answered by, which starts for it: a machine that restarted since the list still answers. */
    private async composerProcess(id: string): Promise<Running> {
        const grant = await this.grantedTo(id);

        if (grant.manifest === null) {
            throw new ExtensionRefusal('not-found', `No extension ${id} on this machine`);
        }

        return this.runningFor(id);
    }

    private async composerText(running: Running, message: object, label: string): Promise<string> {
        try {
            return composerTextRead(await this.send(running, message, label));
        } catch (e) {
            throw e instanceof ExtensionRefusal ? e : new ExtensionRefusal('failed', errorText(e));
        }
    }

    /*
     * The agent providers the enabled extensions list in their manifests. One whose process described it comes with
     * that description; one whose process does not run comes with null, so what was known of it can stand. With
     * `start` the process of each starts for the list.
     */
    async agentProviders(start: boolean): Promise<{ extension: string; id: string; version: string; described: AgentProviderDescription | null }[]> {
        const providers: { extension: string; id: string; version: string; described: AgentProviderDescription | null }[] = [];

        for (const extension of await this.options.store.list()) {
            if (isDamaged(extension) || !extension.enabled || this.refusedReason(extension) !== null || this.options.store.serverEntry(extension) === null) {
                continue;
            }

            const { id, version } = extension.manifest;
            const ids = providedIds(extension.manifest, 'agentProviders', allowsProposed(this.provenanceOf(extension)));

            if (ids.length === 0) {
                continue;
            }

            let running = this.running.get(id);

            try {
                running = start ? await this.runningFor(id) : running;
            } catch (e) {
                void bestEffort('files.append', this.files.append(this.options.store.logFile(id), `Its agents were not listed: ${errorText(e)}\n`));
            }

            for (const provider of ids) {
                providers.push({ extension: id, id: provider, version, described: running?.agentProviders.get(provider) ?? null });
            }
        }

        return providers;
    }

    /*
     * The UI sources of this machine's extensions. A source says what it is from its own process: with `start` that
     * starts for the list, as for `launchSources`, and without it only a process that runs says its sources.
     */
    async uiSources(start: boolean): Promise<{ extension: string; id: string; described: UiSourceDescription }[]> {
        const sources: { extension: string; id: string; described: UiSourceDescription }[] = [];

        for (const extension of await this.options.store.list()) {
            if (isDamaged(extension) || !extension.enabled || this.refusedReason(extension) !== null || this.options.store.serverEntry(extension) === null) {
                continue;
            }

            const { id } = extension.manifest;
            const ids = providedIds(extension.manifest, 'uiSources', allowsProposed(this.provenanceOf(extension)));

            if (ids.length === 0) {
                continue;
            }

            try {
                const running = start ? await this.runningFor(id) : this.running.get(id);

                for (const source of running === undefined ? [] : ids) {
                    const described = running?.uiSources.get(source);

                    if (described !== undefined) {
                        sources.push({ extension: id, id: source, described });
                    }
                }
            } catch (e) {
                void bestEffort('files.append', this.files.append(this.options.store.logFile(id), `Its UI sources were not listed: ${errorText(e)}\n`));
            }
        }

        return sources;
    }

    /* What a UI source answers a block, read in its extension's own process. Only a source of a process that runs answers. */
    async readUiSource(id: string, source: string, args: Record<string, unknown>, project: ExtensionProject): Promise<unknown> {
        const running = this.running.get(id);

        if (running?.uiSources.has(source) !== true) {
            throw new ExtensionRefusal('not-found', `${id} supplies no UI source ${source}`);
        }

        try {
            return uiAnswerRead(await this.send(running, { type: 'uiSource', source, input: { args, project } }, `${id} UI source ${source}`));
        } catch (e) {
            throw e instanceof ExtensionRefusal ? e : new ExtensionRefusal('failed', errorText(e));
        }
    }

    /*
     * The notification channels the extensions of this machine supply, from their manifests, so Settings lists one
     * before its `server/` ran. A process that runs names its channel; one that does not is not started for a list.
     */
    async notificationChannels(): Promise<ListedChannel[]> {
        return (await this.suppliers('notificationChannels')).flatMap(({ id, name, ids: [ids = []] }) =>
            ids.map((channel) => ({
                extension: id,
                id: channel,
                ...(this.running.get(id)?.notificationChannels.get(channel) ?? { title: unnamed(name, channel, ids) })
            }))
        );
    }

    /*
     * Hands a channel one notification, in its extension's own process, which starts for it. Never rejects: a channel
     * that is gone, throws or does not answer in time loses this notification alone, and its log says why.
     */
    async deliverNotification(id: string, channel: string, notification: object): Promise<boolean> {
        try {
            if (!(await this.notificationChannels()).some((listed) => listed.extension === id && listed.id === channel)) {
                return false;
            }

            const running = await this.runningFor(id);

            if (!running.notificationChannels.has(channel)) {
                throw new ExtensionRefusal('not-found', `${id} lists the notification channel ${channel} and did not define it`);
            }

            await this.send(running, { type: 'notificationChannel', channel, input: notification }, `${id} notification channel ${channel}`);

            return true;
        } catch (e) {
            await bestEffort('files.append', this.files.append(this.options.store.logFile(id), `${channel} did not deliver a notification: ${errorText(e)}\n`));

            return false;
        }
    }

    /* A profile whose answer fails or never comes still shows: picking it says what is wrong. */
    private async profileShows(id: string, running: Running, profile: string, project: ExtensionProject): Promise<boolean> {
        try {
            const asked = this.send(running, { type: 'profile', profile, method: 'available', input: project }, `${id} profile ${profile}`, {
                timeout: SHOWS_TIMEOUT_MS
            });

            return (await asked) !== false;
        } catch (e) {
            this.note(id, `Whether the profile ${profile} shows is not known, so it does: ${errorText(e)}`);

            return true;
        }
    }

    /*
     * What a terminal profile starts, asked of the extension's own process, which starts for it. The extension only
     * describes: the session that runs the program is the machine's.
     */
    async profileSpawn(id: string, profile: string, context: { project: ExtensionProject; cwd: string }): Promise<SpawnDescription> {
        const grant = await this.grantedTo(id);

        if (grant.manifest === null) {
            throw new ExtensionRefusal('not-found', `No extension ${id} on this machine`);
        }

        refuse(terminalProfileRefusal(grant.manifest, profile, grant.proposedAllowed));

        const running = await this.runningFor(id);
        const defined = running.profiles.get(profile);

        if (defined === undefined) {
            throw new ExtensionRefusal('not-found', `${id} lists the terminal profile ${profile} and did not define it`);
        }

        if (defined.available && !(await this.profileShows(id, running, profile, context.project))) {
            throw new ExtensionRefusal('refused', `${defined.title} is not available in this project`);
        }

        const described = SpawnDescriptionSchema.safeParse(
            await this.send(running, { type: 'profile', profile, method: 'spawn', input: context }, `${id} profile ${profile}`)
        );

        if (!described.success) {
            throw new ExtensionRefusal('failed', `${defined.title} described nothing to start: ${described.error.issues[0]?.message ?? 'invalid'}`);
        }

        return described.data;
    }

    /*
     * What the manifest asks for as it is stored once no change of what runs is under way, so an update that drops a
     * permission takes it away at once, and nothing for one that is turned off. A store read that a change came between
     * is read again, as `runningFor` does. With `running`, also nothing once that process is no longer the one that runs:
     * an ask that came in before a turn off is not answered after it.
     */
    private async grantedTo(id: string, running?: Running): Promise<ExtensionGrant> {
        await this.lifecycles.get(id);

        const generation = this.generations.get(id);
        const extension = await this.options.store.get(id);

        if (this.generations.get(id) !== generation || this.lifecycles.has(id)) {
            return this.grantedTo(id, running);
        }

        const check = (): void => {
            if (running !== undefined && this.running.get(id) !== running) {
                throw stopped();
            }

            // Every change of what runs stops it, which moves the generation.
            if (this.generations.get(id) !== generation) {
                throw new ExtensionRefusal('unavailable', `${id} changed while it asked`);
            }
        };

        check();

        if (extension?.enabled === false) {
            throw new ExtensionRefusal('unavailable', `${id} is turned off`);
        }

        const refused = extension === null ? null : this.refusedReason(extension);

        if (refused !== null) {
            throw new ExtensionRefusal('unavailable', refused);
        }

        return {
            permissions: permissionsOf(extension?.manifest),
            manifest: extension?.manifest ?? null,
            proposedAllowed: extension !== null && allowsProposed(this.provenanceOf(extension)),
            check
        };
    }

    /* What a client with no shell of its own loads. Not its server part, which only runs here. */
    async clientFiles(id: string): Promise<{ hash: string; files: Record<string, string> }> {
        const extension = await this.options.store.get(id);

        if (extension === null) {
            throw new ExtensionRefusal('not-found', `No extension ${id} on this machine`);
        }

        return { hash: extension.hash, files: await clientFilesOf(extension.folder, extension.manifest) };
    }

    /* What a process asks inside its `onDispose`: a last write lands, and anything else is too late to start. */
    private async answerStopping(id: string, running: Running, { id: ask, method, args }: { id: number; method: string; args: unknown[] }): Promise<void> {
        const reply = (answer: object): void => void running.child.stdin.write(`${JSON.stringify({ type: 'answer', id: ask, ...answer })}\n`);

        try {
            if (!STORAGE_ASKS.has(method)) {
                throw stopped();
            }

            reply({ result: (await this.answerStorage(id, method, args)) ?? null });
        } catch (e) {
            const { code, message } = extensionFailureOf(e);

            reply({ error: message, code });
        }
    }

    private answerStorage(id: string, method: string, args: unknown[]): Promise<unknown> {
        const key = String(args[0]);

        if (method === 'storage.get') {
            // In an object, since a value that is not there crosses the pipe as nothing at all.
            return this.storageGet(id, key).then((value) => ({ value }));
        }

        if (method === 'storage.keys') {
            return this.storageKeys(id);
        }

        return method === 'storage.set' ? this.storageSet(id, key, args[1]) : this.storageDelete(id, key);
    }

    private async answerAsk(id: string, running: Running, method: string, args: unknown[], signal: AbortSignal): Promise<unknown> {
        const grant = await this.grantedTo(id, running);

        refuse(askRefusal(id, method, grant.permissions));

        if (STORAGE_ASKS.has(method)) {
            return this.answerStorage(id, method, args);
        }

        if (method === 'project') {
            const [projectId, call, callArgs] = args as [unknown, unknown, unknown];

            if (typeof projectId !== 'string' || typeof call !== 'string' || !Array.isArray(callArgs)) {
                throw new ExtensionRefusal('invalid-input', 'A project call names a project, a call and its arguments');
            }

            // In an object, since a call with nothing to answer crosses the pipe as nothing at all.
            return { value: await this.calls.run(id, grant, { projectId, call, args: callArgs, signal }, this.callerOf(id, running)) };
        }

        if (method === 'projects.list') {
            return (await this.options.openProjects?.()) ?? [];
        }

        // Stopping a watch takes no project, since a stop only knows the number the watch went under.
        if (method === 'files.unwatch') {
            this.options.machine?.files().unwatch(id, watchNameOf(running, Number(args[0])));

            return null;
        }

        if (method === 'machine.linuxRuntime' && this.options.linuxRuntime !== undefined) {
            return this.options.linuxRuntime(args[0]);
        }

        if (method === 'languages.add') {
            const add = this.options.addLanguageServer;

            if (add === undefined) {
                throw new ExtensionRefusal('unavailable', 'This machine does not add language servers for an extension');
            }

            // Between the changes of what runs, so a turn off either waits for it and takes it away, or comes first and refuses it.
            return this.lifecycle(id, async () => {
                grant.check();

                return add(id, args[0] as object);
            });
        }

        throw new ExtensionRefusal('unavailable', `This machine does not answer ${method}`);
    }

    /* What a project call of this process reaches of the process itself. */
    private callerOf(id: string, running: Running): ServerCaller {
        return {
            watchName: (watch) => watchNameOf(running, watch),
            fileChanged: (watch, paths) => {
                if (this.running.get(id) === running) {
                    running.child.stdin.write(`${JSON.stringify({ type: 'fileChanged', watch, paths })}\n`);
                }
            },
            agentPiece: (run, text) => {
                if (this.running.get(id) === running) {
                    running.child.stdin.write(`${JSON.stringify({ type: 'agentPiece', run, text })}\n`);
                }
            },
            notify: ({ title, body, ...opens }) => {
                const said = this.titled(id, running, 'The notification', title, NOTIFICATION_TITLE_LENGTH);
                const told = this.titled(id, running, 'The notification', body, NOTIFICATION_BODY_LENGTH);

                this.sinks.emit({
                    event: 'extension.notification',
                    payload: {
                        id,
                        name: running.manifest.name,
                        ...opens,
                        ...said,
                        body: told.title,
                        ...(told.titles === undefined ? {} : { bodies: told.titles })
                    }
                });
            },
            problemSource: (source) => running.problemSources.get(source)?.title
        };
    }

    /* `language` is what a failure is worded in; everything the machine itself asks for reads in English. */
    private send(
        running: Running,
        message: object,
        label: string,
        { timeout = ANSWER_TIMEOUT_MS, language = 'en' }: { timeout?: number; language?: string } = {}
    ): Promise<unknown> {
        const id = running.nextCall;

        running.nextCall += 1;

        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                running.pending.delete(id);
                reject(new ExtensionRefusal('timeout', `${label} did not answer in time`));
            }, timeout);

            running.pending.set(id, { resolve, reject, timer, language });
            running.child.stdin.write(`${JSON.stringify({ ...message, id })}\n`);
        });
    }

    private exited(id: string, running: Running, reason: Error): void {
        this.failPending(running, reason);

        if (running.stopping || this.running.get(id) !== running) {
            return;
        }

        this.running.delete(id);
        this.forgetTools(id);
        this.forgetHeld(id);
        this.options.followed?.();
        this.crashes.add(
            id,
            running.startedAt,
            // No call comes to start one that only follows events, so it would hear nothing until the machine restarts.
            startsWithMachine(running.manifest)
                ? () => void this.runningFor(id).catch((e: unknown) => console.warn(`Extension ${id} did not start again: ${errorText(e)}`))
                : undefined
        );
        this.changed();
        this.options.providersChanged?.(id);
    }

    private failPending(running: Running, reason: Error): void {
        running.failStart(reason);

        for (const pending of running.pending.values()) {
            clearTimeout(pending.timer);
            pending.reject(reason);
        }

        running.pending.clear();

        // Nobody is left to read what the process asked, so a CLI it waited on stops with it.
        for (const ask of running.asks.values()) {
            ask.abort();
        }

        running.asks.clear();
    }
}
