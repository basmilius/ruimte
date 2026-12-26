import { lstat, mkdir, readdir, readFile, readlink, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileExists } from '@adecore/utils/fs';
import { LanguageServerKindSchema, type LanguageServerKind } from '@ruimte/contracts';
import { downloadFile } from '../disk/download.ts';
import { sha256 } from '../disk/hash.ts';
import { errorText } from '../error-text.ts';
import { GIT } from '../git/bare-repository.ts';
import { LanguageLog } from './log.ts';
import {
    cargoCommand,
    fetchStubs,
    installRelease,
    isNativeKind,
    nativeHasStubs,
    nativeProgramFile,
    nativeProgramOf,
    nativeStorageOf,
    nativeStubsOf,
    nativeTitleOf,
    NativePolicy,
    stubsComplete,
    type Download,
    type NativeKind,
    type NativePlan
} from './native.ts';
import { PackageStore } from './package-store.ts';
import { CATALOG_KINDS, KIND_PROFILES, type CatalogKind } from './profiles.ts';
import { runCommand, type LanguageRuntime, type RunCommand } from './runtime.ts';
import {
    isToolchainKind,
    toolchainCandidates,
    toolchainMissingOf,
    toolchainPath,
    toolchainProgramOf,
    toolchainVersionSpecOf,
    type ToolchainKind
} from './toolchain.ts';
import { pinnedVersionsOf, versionOf, type NpmKind } from './versions.ts';

const MARKER = 'installed.json';
const SELECTION = 'current.json';
const VERSIONS = 'versions';
/* The install from before installs had a folder each: the packages, the program and the marker in the kind's own folder. */
const LEGACY = 'legacy';
const LEGACY_ENTRIES = [MARKER, 'package.json', 'bun.lock', 'bun.lockb', 'node_modules', 'bin'];
/* A checkout builds into itself, so it has one install that a build replaces. */
const DEV = 'dev';

/* What an install of a native kind says when this build has neither a checkout nor a pinned release of it. */
const NO_RELEASE = 'No release of this server is available yet';

type InstallState = 'installed' | 'installing' | 'missing';

/* A checkout's commit and a hash of what was changed in it, or null when it cannot be read. */
export type CheckoutRevision = (folder: string) => Promise<string | null>;

export interface LanguageInstallerOptions {
    /* `$RUIMTE_HOME/language-servers`. */
    root: string;
    runtime: LanguageRuntime;
    run?: RunCommand;
    now?: () => number;
    /* Where the native kinds come from; none by default, so a daemon with no checkout and no release has nothing to install. */
    native?: NativePolicy;
    download?: Download;
    /* A kind changed state: an install began or ended. */
    onChange: (kind: CatalogKind) => void;
    /* A kind runs another install now: an update, a rebuild or a step back, so what runs it has to start again. */
    onSwitched?: (kind: CatalogKind) => void;
    checkoutRevision?: CheckoutRevision;
    /* Where a toolchain's program may be; the PATH and rustup's own folder by default. */
    findProgram?: (program: string) => string[];
}

interface Marker {
    versions?: Record<string, string>;
    /* Native kinds: whether a checkout built the server (`dev`) or a release supplied it. */
    source?: string;
    /* Native kinds that read stubs: the commit of the stubs installed beside it. */
    stubs?: string;
    /* What a person reads as the version of the install; a legacy marker has none. */
    version?: string;
    executable?: string;
    /* A checkout: the revision it was built at (`CheckoutRevision`). */
    revision?: string;
    installedAt?: number;
    /* Npm kinds: the id of the shared package set the install links to; none for an install that holds its own packages. */
    packages?: string;
}

/* `current.json`: the install a kind runs, and the one before it a person can go back to. */
interface Selection {
    current: string;
    previous?: string;
}

interface Install {
    id: string;
    directory: string;
    marker: Marker;
}

interface Installs {
    current: Install | null;
    previous: Install | null;
}

/* What a newer pin or a changed checkout offers over the install a kind runs. */
interface InstallUpdate {
    version: string;
    /* A checkout that changed since its build, which a build brings in. */
    rebuild?: true;
}

/* The commit of a checkout, and a hash of what was changed in it since, read with git and never changing it. */
const gitRevision: CheckoutRevision = async (folder) => {
    const output = async (args: string[]): Promise<string | null> => {
        try {
            const child = Bun.spawn([...GIT, '-C', folder, ...args], { stdout: 'pipe', stderr: 'ignore' });
            const [text, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
            return code === 0 ? text : null;
        } catch {
            return null;
        }
    };
    const [head, diff, untracked] = await Promise.all([
        output(['rev-parse', 'HEAD']),
        output(['diff', '--no-ext-diff', '--no-textconv', 'HEAD']),
        output(['ls-files', '--others', '--exclude-standard', '-z'])
    ]);
    if (head === null || diff === null || untracked === null) {
        return null;
    }
    if (diff === '' && untracked === '') {
        return head.trim();
    }
    // Git says nothing of what is in a file it does not track, so its size and time stand for that.
    const files = await Promise.all(
        untracked
            .split('\0')
            .filter((path) => path !== '')
            .map(async (path) => {
                const stats = await lstat(join(folder, path)).catch(() => null);
                return `${path} ${stats?.size} ${stats?.mtimeMs}`;
            })
    );
    return `${head.trim()}+${sha256([diff, ...files].join('\n')).slice(0, 12)}`;
};

/*
 * Puts the pinned servers of a kind under `$RUIMTE_HOME/language-servers/<kind>`, with the daemon's own
 * runtime acting as `bun install`, and never on its own: `install` and `rollback` are called for a person's
 * request only. Scripts of the packages do not run. Each install has a folder of its own under `versions`,
 * and `current.json` names the one the kind runs and the one before it, so a pin that moved with an update of
 * Ruimte leaves the kind running what it has, offers the newer one, and installs it beside the old one before
 * it switches. One previous install stays for a step back; anything older goes at the next switch. A server
 * that is a program of its own has to print its version before its marker is written. A native kind
 * (`native.ts`) is not packages: a checkout builds its server with cargo, a release is downloaded and checked
 * against its pinned SHA-256, and either way the standard library stubs come with it, kept beside every install.
 */
export class LanguageInstaller {
    private readonly options: LanguageInstallerOptions;
    private readonly run: RunCommand;
    private readonly installing = new Map<CatalogKind, Promise<void>>();
    private readonly failures = new Map<CatalogKind, string>();
    private readonly logs = new Map<CatalogKind, LanguageLog>();
    private readonly native: NativePolicy;
    private readonly store: PackageStore;
    /* What each kind has installed, as last read, for the answers that cannot wait for the disk. */
    private readonly known = new Map<CatalogKind, Installs>();
    private readonly revisions = new Map<NativeKind, string | null>();
    /* The program of a toolchain kind this machine has, as last looked for; null when it has none. */
    private readonly toolchains = new Map<ToolchainKind, { executable: string; version: string } | null>();

    constructor(options: LanguageInstallerOptions) {
        this.options = options;
        this.run = options.run ?? runCommand;
        this.native = options.native ?? new NativePolicy({ checkouts: {} });
        this.store = new PackageStore({ root: options.root, runtime: options.runtime, run: this.run, now: this.now });
    }

    private get now(): () => number {
        return this.options.now ?? Date.now;
    }

    async load(): Promise<void> {
        await this.store.recover();
        await this.adoptInstalls();
        await Promise.all(CATALOG_KINDS.map((kind) => (isToolchainKind(kind) ? this.detect(kind) : this.refresh(kind))));
    }

    /* The version a kind runs, or for one not installed the version an install brings; empty for a native kind this build cannot install. */
    versionOf(kind: CatalogKind): string {
        if (isToolchainKind(kind)) {
            return this.toolchains.get(kind)?.version ?? '';
        }
        const current = this.known.get(kind)?.current;
        return current ? (current.marker.version ?? this.legacyVersionOf(kind, current.marker)) : this.pinnedVersionOf(kind);
    }

    /* The version an install brings now; nothing for a toolchain kind, whose version is the toolchain's. */
    pinnedVersionOf(kind: CatalogKind): string {
        if (isToolchainKind(kind)) {
            return '';
        }
        return isNativeKind(kind) ? (this.pinnedPlanOf(kind)?.version ?? '') : versionOf(kind);
    }

    /* A native kind this build has no way to install: no checkout to build from and no release pinned. */
    isUnavailable(kind: CatalogKind): boolean {
        return isNativeKind(kind) && this.pinnedPlanOf(kind) === null;
    }

    /* What a native kind runs: the program of the install in use and the stubs beside it. Null for any other kind and for one not installed. */
    launchOf(kind: CatalogKind): { executable: string; stubsCommit?: string } | null {
        if (isToolchainKind(kind)) {
            const found = this.toolchains.get(kind);
            return found ? { executable: found.executable } : null;
        }
        if (!isNativeKind(kind)) {
            return null;
        }
        const current = this.known.get(kind)?.current;
        const executable = current ? this.executableOf(kind, current) : null;
        if (!current || executable === null) {
            return null;
        }
        if (!nativeHasStubs(kind)) {
            return { executable };
        }
        const stubs = current.marker.stubs;
        return stubs === undefined ? null : { executable, stubsCommit: stubs };
    }

    /* `$RUIMTE_HOME/language-servers/<kind>`, which holds the installs, the selection and what every install shares. */
    directoryOf(kind: LanguageServerKind): string {
        return join(this.options.root, kind);
    }

    /* The folder the kind runs from: its install's for the packages of an npm kind, its own for a native kind, whose storage every install shares. */
    installDirectoryOf(kind: CatalogKind): string {
        if (isNativeKind(kind)) {
            return this.directoryOf(kind);
        }
        return this.known.get(kind)?.current?.directory ?? this.directoryOf(kind);
    }

    /* What an install would bring over the one the kind runs: a newer pin, or a checkout that changed. Null when it runs what it would get, or runs nothing. */
    updateOf(kind: CatalogKind): InstallUpdate | null {
        const current = this.known.get(kind)?.current;
        if (!current || isToolchainKind(kind)) {
            return null;
        }
        if (!isNativeKind(kind)) {
            return this.matchesPins(kind, current.marker) ? null : { version: versionOf(kind) };
        }
        const plan = this.pinnedPlanOf(kind);
        if (plan === null) {
            return null;
        }
        const rebuild = plan.source === 'dev' ? ({ rebuild: true } as const) : {};
        if (!this.matchesPins(kind, current.marker)) {
            return { version: plan.version, ...rebuild };
        }
        const revision = this.revisions.get(kind);
        return plan.source === 'dev' && revision != null && current.marker.revision !== revision ? { version: plan.version, rebuild: true } : null;
    }

    /* The stubs commits the current and the previous install of a kind read, which pruning keeps. */
    keptStubsOf(kind: CatalogKind): string[] {
        const known = this.known.get(kind);

        return [known?.current?.marker.stubs, known?.previous?.marker.stubs].filter((commit) => commit !== undefined);
    }

    previousOf(kind: CatalogKind): string | null {
        const previous = this.known.get(kind)?.previous;
        return previous ? (previous.marker.version ?? this.legacyVersionOf(kind, previous.marker)) : null;
    }

    /* Reads again the revision of every checkout a native kind builds from, which a change in the checkout moves. */
    async refreshCheckouts(): Promise<void> {
        for (const kind of LanguageServerKindSchema.options.filter(isNativeKind)) {
            const plan = this.pinnedPlanOf(kind);
            if (plan?.source === 'dev' && plan.checkout !== undefined) {
                this.revisions.set(kind, await this.checkoutRevision(plan.checkout));
            }
        }
    }

    logOf(kind: CatalogKind): LanguageLog {
        let log = this.logs.get(kind);
        if (!log) {
            log = new LanguageLog(this.options.now);
            this.logs.set(kind, log);
        }
        return log;
    }

    /* Why the last install of the kind failed, until the next one starts; for a toolchain kind this machine lacks, how to get it. */
    failureOf(kind: CatalogKind): string | null {
        const failure = this.failures.get(kind) ?? null;
        if (failure === null && isToolchainKind(kind) && this.toolchains.has(kind) && this.toolchains.get(kind) === null) {
            return toolchainMissingOf(kind);
        }
        return failure;
    }

    async state(kind: CatalogKind): Promise<InstallState> {
        if (this.installing.has(kind)) {
            return 'installing';
        }
        return (await this.isInstalled(kind)) ? 'installed' : 'missing';
    }

    /* Whether the install the kind runs is whole, whichever version it is; for a toolchain kind, whether its program was found. */
    async isInstalled(kind: CatalogKind): Promise<boolean> {
        if (isToolchainKind(kind)) {
            const found = this.toolchains.has(kind) ? this.toolchains.get(kind) : await this.detect(kind);
            return found !== null && found !== undefined;
        }
        const { current } = await this.refresh(kind, false);
        return current !== null && (await this.isWhole(kind, current));
    }

    /* Starts the install, or joins the one that runs. The answer settles when it ends; a failure is `failureOf` and the log, never a throw. */
    install(kind: CatalogKind): Promise<void> {
        const running = this.installing.get(kind);
        if (running) {
            return running;
        }
        const work = this.perform(kind).finally(() => {
            this.installing.delete(kind);
            this.options.onChange(kind);
        });
        this.installing.set(kind, work);
        this.options.onChange(kind);
        return work;
    }

    /* Goes back to the install before the one in use, which becomes the one to go back to in turn. */
    async rollback(kind: CatalogKind): Promise<void> {
        if (isToolchainKind(kind)) {
            throw new Error("The version of this server is the toolchain's, so there is no earlier one here to go back to");
        }
        if (this.installing.has(kind)) {
            throw new Error('An install of this server is running');
        }
        const selection = await this.readSelection(kind);
        const { previous } = await this.refresh(kind);
        if (selection === null || selection.previous === undefined || previous === null || !(await this.isWhole(kind, previous))) {
            throw new Error('There is no earlier version of this server to go back to');
        }
        const started = this.now();
        await this.select(kind, { current: selection.previous, previous: selection.current });
        this.logOf(kind).push('install', `Went back to ${this.versionOf(kind)} from ${this.previousOf(kind) ?? ''} in ${this.now() - started} ms`);
        this.options.onSwitched?.(kind);
    }

    private pinnedPlanOf(kind: NativeKind): NativePlan | null {
        return this.native.plan(kind, this.directoryOf(kind));
    }

    private get downloader(): Download {
        return this.options.download ?? downloadFile;
    }

    private get checkoutRevision(): CheckoutRevision {
        return this.options.checkoutRevision ?? gitRevision;
    }

    private folderOf(kind: CatalogKind, id: string): string {
        return id === LEGACY ? this.directoryOf(kind) : join(this.directoryOf(kind), VERSIONS, id);
    }

    /* The id an install of the pins takes: a hash of the packages, the version of a release, or the one install of a checkout. */
    private pinnedIdOf(kind: CatalogKind): string | null {
        if (isToolchainKind(kind)) {
            return null;
        }
        if (isNativeKind(kind)) {
            const plan = this.pinnedPlanOf(kind);
            return plan === null ? null : plan.source === 'dev' ? DEV : plan.version;
        }
        const pins = Object.entries(pinnedVersionsOf(kind)).sort(([left], [right]) => left.localeCompare(right));
        return `${versionOf(kind)}-${sha256(JSON.stringify(pins)).slice(0, 8)}`;
    }

    private async readSelection(kind: CatalogKind): Promise<Selection | null> {
        try {
            const selection = JSON.parse(await readFile(join(this.directoryOf(kind), SELECTION), 'utf8')) as Selection;
            return typeof selection.current === 'string' ? selection : null;
        } catch {
            return (await this.readMarker(this.directoryOf(kind))) === null ? null : { current: LEGACY };
        }
    }

    private async readMarker(folder: string): Promise<Marker | null> {
        try {
            const marker = JSON.parse(await readFile(join(folder, MARKER), 'utf8')) as Marker;
            return { ...marker, versions: marker.versions ?? {} };
        } catch {
            return null;
        }
    }

    private async readInstall(kind: CatalogKind, id: string | undefined): Promise<Install | null> {
        if (id === undefined) {
            return null;
        }
        const directory = this.folderOf(kind, id);
        const marker = await this.readMarker(directory);
        return marker === null ? null : { id, directory, marker };
    }

    /* Reads what a kind has installed; the install before the one in use only changes with a switch, so a start asks for the current one alone. */
    private async refresh(kind: CatalogKind, withPrevious = true): Promise<Installs> {
        const selection = await this.readSelection(kind);
        const current = await this.readInstall(kind, selection?.current);
        const previous = withPrevious ? await this.readInstall(kind, selection?.previous) : (this.known.get(kind)?.previous ?? null);
        const installs = { current, previous: selection?.previous === undefined ? null : previous };
        this.known.set(kind, installs);
        return installs;
    }

    /* A legacy marker names its packages and not a version to read; the main package is that version. */
    private legacyVersionOf(kind: CatalogKind, marker: Marker): string {
        if (isToolchainKind(kind)) {
            return '';
        }
        if (isNativeKind(kind)) {
            return marker.versions?.[nativeProgramOf(kind)] ?? '';
        }
        const main = Object.keys(pinnedVersionsOf(kind))[0];
        return (main === undefined ? undefined : marker.versions?.[main]) ?? '';
    }

    /* The program a native install runs: the one its marker names, or for a legacy install the one it left in the kind's folder or the checkout's. */
    private executableOf(kind: NativeKind, install: Install): string | null {
        if (install.marker.executable !== undefined) {
            return install.marker.executable;
        }
        const plan = this.native.plan(kind, install.directory);
        if (install.marker.source === 'dev') {
            return plan?.source === 'dev' ? plan.executable : null;
        }
        return join(install.directory, 'bin', nativeProgramFile(kind, process.platform));
    }

    private matchesPins(kind: CatalogKind, marker: Marker): boolean {
        if (isToolchainKind(kind)) {
            return true;
        }
        if (isNativeKind(kind)) {
            const plan = this.pinnedPlanOf(kind);
            return (
                plan !== null && marker.versions?.[nativeProgramOf(kind)] === plan.version && marker.source === plan.source && marker.stubs === plan.stubsCommit
            );
        }
        return Object.entries(pinnedVersionsOf(kind)).every(([name, version]) => marker.versions?.[name] === version);
    }

    private async isWhole(kind: CatalogKind, install: Install): Promise<boolean> {
        if (isNativeKind(kind)) {
            const executable = this.executableOf(kind, install);
            if (executable === null || !(await fileExists(executable))) {
                return false;
            }
            if (!nativeHasStubs(kind)) {
                return true;
            }
            const stubs = install.marker.stubs;
            return stubs !== undefined && (await stubsComplete(nativeStubsOf(this.directoryOf(kind), stubs)));
        }
        const entries = KIND_PROFILES[kind].components.map((component) => join(install.directory, 'node_modules', component.entry));
        return (await Promise.all(entries.map(fileExists))).every(Boolean);
    }

    /*
     * Whether a program runs here and says the version with `--version`. A download or a build of another
     * platform leaves a file that only looks right, so every program of its own has to pass this.
     */
    private async reportsVersion(command: string, cwd: string, version: string, push: (line: string) => void): Promise<boolean> {
        const lines: string[] = [];
        const code = await this.run({ command, args: ['--version'], cwd, env: {} }, (line) => {
            lines.push(line);
            push(line);
        });
        return code === 0 && lines.some((line) => line.includes(version));
    }

    private async verifyPrograms(kind: NpmKind, directory: string, log: LanguageLog): Promise<void> {
        for (const component of KIND_PROFILES[kind].components.filter((candidate) => candidate.native)) {
            const command = join(directory, 'node_modules', component.entry);
            if (!(await this.reportsVersion(command, directory, versionOf(kind), (line) => log.push('install', line)))) {
                throw new Error(`The ${component.name} server did not report version ${versionOf(kind)}`);
            }
        }
    }

    /*
     * Looks for the program of a toolchain kind: the first candidate that runs and names itself for
     * `--version`. A rustup proxy without its component is on the PATH all the same, and only running it tells.
     */
    private async detect(kind: ToolchainKind): Promise<{ executable: string; version: string } | null> {
        const program = toolchainProgramOf(kind);
        const candidates = (this.options.findProgram ?? toolchainCandidates)(program);
        const { program: asker, args, parse } = toolchainVersionSpecOf(kind);
        let found: { executable: string; version: string } | null = null;
        for (const executable of candidates) {
            if (!(await fileExists(executable))) {
                continue;
            }
            const lines: string[] = [];
            const command = asker === undefined ? executable : join(dirname(executable), asker);
            const code = await this.run({ command, args, cwd: dirname(executable), env: { PATH: toolchainPath(kind) } }, (line) => lines.push(line)).catch(
                () => null
            );
            const version = code === 0 ? parse(lines) : null;
            if (version !== null) {
                found = { executable, version };
                break;
            }
        }
        this.toolchains.set(kind, found);
        return found;
    }

    private async perform(kind: CatalogKind): Promise<void> {
        const log = this.logOf(kind);
        const started = this.now();
        this.failures.delete(kind);
        if (isToolchainKind(kind)) {
            const found = await this.detect(kind);
            if (found === null) {
                log.push('install', toolchainMissingOf(kind));
                return;
            }
            log.push('install', `Found ${toolchainProgramOf(kind)} ${found.version} at ${found.executable}`);
            this.options.onSwitched?.(kind);
            return;
        }
        try {
            if ((await this.isInstalled(kind)) && this.updateOf(kind) === null) {
                return;
            }
            const id = this.pinnedIdOf(kind);
            if (id === null) {
                throw new Error(NO_RELEASE);
            }
            const target = this.folderOf(kind, id);
            const there = id === DEV ? null : await this.readInstall(kind, id);
            // The version a person went back from is still whole beside the one in use, so going forward again takes it as it is.
            if (there !== null && this.matchesPins(kind, there.marker) && (await this.isWhole(kind, there))) {
                await this.switchTo(kind, id);
                log.push('install', `Using ${there.marker.version ?? id} again`);
                this.options.onSwitched?.(kind);
                return;
            }
            if (id !== DEV) {
                // A folder an earlier attempt left half done is started over; the install the kind runs is never this one.
                await this.removeInstallFolder(target);
            }
            await mkdir(target, { recursive: true });
            if (isNativeKind(kind)) {
                await this.performNative(kind, target, log);
            } else {
                await this.performPackages(kind, target, log);
            }
            await this.switchTo(kind, id);
            log.push('install', `Installed in ${((this.now() - started) / 1000).toFixed(1)} s`);
            this.options.onSwitched?.(kind);
        } catch (error) {
            const message = errorText(error);
            this.failures.set(kind, message);
            log.push('install', `Failed: ${message}`);
        }
    }

    private async performPackages(kind: NpmKind, target: string, log: LanguageLog): Promise<void> {
        const dependencies = pinnedVersionsOf(kind);

        await writeFile(join(target, 'package.json'), `${JSON.stringify({ name: `ruimte-language-server-${kind}`, private: true, dependencies }, null, 2)}\n`);

        // Windows does not link folders without a privilege, so there an install holds its own packages.
        if (process.platform === 'win32') {
            await this.installOwnPackages(kind, target, dependencies, log);
            await this.verifyPrograms(kind, target, log);
            await this.writeMarker(target, { versions: dependencies, version: versionOf(kind) });

            return;
        }

        const entries = KIND_PROFILES[kind].components.map((component) => component.entry);
        const lease = await this.store.ensure(dependencies, entries, (line) => log.push('install', line));

        try {
            // Relative, so the whole language-servers folder can move and a link never points outside it.
            await symlink(relative(target, join(lease.folder, 'node_modules')), join(target, 'node_modules'), 'dir');
            await this.verifyPrograms(kind, target, log);
            await this.writeMarker(target, { versions: dependencies, version: versionOf(kind), packages: lease.setId });
        } finally {
            lease.release();
        }
    }

    private async installOwnPackages(kind: NpmKind, target: string, dependencies: Record<string, string>, log: LanguageLog): Promise<void> {
        const { runtime } = this.options;

        log.push(
            'install',
            `Installing ${Object.entries(dependencies)
                .map(([name, version]) => `${name}@${version}`)
                .join(', ')}`
        );

        const code = await this.run(
            { command: runtime.command, args: [...runtime.args, 'install', '--ignore-scripts'], cwd: target, env: runtime.env },
            (line) => log.push('install', line)
        );

        if (code !== 0) {
            throw new Error(`The installer exited with code ${code}`);
        }

        for (const component of KIND_PROFILES[kind].components) {
            const entry = join(target, 'node_modules', component.entry);

            if (!(await fileExists(entry))) {
                throw new Error(`The install did not leave ${entry}`);
            }
        }
    }

    /* Awaited by `load` before any server starts, so a server never runs from a tree that is being moved. */
    private async adoptInstalls(): Promise<void> {
        if (process.platform === 'win32') {
            return;
        }

        const started = this.now();
        let first: CatalogKind | null = null;
        let adopted = 0;

        for (const kind of CATALOG_KINDS) {
            if (isNativeKind(kind) || isToolchainKind(kind)) {
                continue;
            }

            const selection = await this.readSelection(kind);

            for (const id of [selection?.current, selection?.previous]) {
                if (id === undefined || id === LEGACY) {
                    continue;
                }

                try {
                    const adoption = await this.store.adopt(this.folderOf(kind, id));

                    if (adoption !== null) {
                        first ??= kind;
                        adopted++;
                        this.logOf(kind).push('install', `Packages of ${id}: ${adoption}`);
                    }
                } catch (error) {
                    // An install that cannot be adopted keeps running from its own packages.
                    this.logOf(kind).push('install', `Could not share the packages of ${id}: ${errorText(error)}`);
                }
            }
        }

        if (first !== null) {
            this.logOf(first).push('install', `Shared the packages of ${adopted} installs in ${this.now() - started} ms`);
        }
    }

    /* The link is removed first, so no `rm` can follow it into the shared set. */
    private async removeInstallFolder(folder: string): Promise<void> {
        const modules = join(folder, 'node_modules');
        const stat = await lstat(modules).catch(() => null);

        if (stat?.isSymbolicLink()) {
            await unlink(modules);
        }

        await rm(folder, { recursive: true, force: true });
    }

    /* The ids of the sets the installs on disk link to or name, or null when the disk could not be read in full. */
    private async referencedSets(): Promise<Set<string> | null> {
        const used = new Set<string>();

        try {
            // Every kind of the wire, not of the catalog: an install of a retired kind stays on disk until a person removes it, and it must keep the set it links to.
            for (const kind of LanguageServerKindSchema.options) {
                if (isNativeKind(kind) || isToolchainKind(kind)) {
                    continue;
                }

                const folders = [this.directoryOf(kind)];

                for (const id of await readdir(join(this.directoryOf(kind), VERSIONS)).catch(ignoreMissing)) {
                    folders.push(join(this.directoryOf(kind), VERSIONS, id));
                }

                for (const folder of folders) {
                    const link = await readlink(join(folder, 'node_modules')).catch(ignoreNotALink);

                    if (link !== null) {
                        const set = dirname(resolve(folder, link));

                        if (dirname(set) === this.store.directory) {
                            used.add(basename(set));
                        }
                    }

                    const marker = await this.readMarker(folder);

                    if (marker?.packages !== undefined) {
                        used.add(marker.packages);
                    }
                }
            }
        } catch {
            return null;
        }

        return used;
    }

    private async performNative(kind: NativeKind, target: string, log: LanguageLog): Promise<void> {
        const plan = this.native.plan(kind, target);
        if (plan === null) {
            throw new Error(NO_RELEASE);
        }
        const push = (line: string): void => log.push('install', line);
        if (plan.source === 'dev') {
            push(`Building ${plan.version} from ${plan.checkout}`);
            await this.build(kind, plan, push);
        } else {
            if (plan.asset === undefined) {
                throw new Error(`This release has no build for ${process.platform}-${process.arch}`);
            }
            await installRelease(plan.asset, target, this.downloader, push);
        }
        if (!(await fileExists(plan.executable))) {
            throw new Error(`The install did not leave ${plan.executable}`);
        }
        if (plan.printsVersion && !(await this.reportsVersion(plan.executable, dirname(plan.executable), plan.version, push))) {
            throw new Error(`The server did not report version ${plan.version}`);
        }
        if (plan.stubsCommit !== undefined) {
            await fetchStubs(this.directoryOf(kind), plan.stubsCommit, this.downloader, push);
        }
        const revision = plan.source === 'dev' && plan.checkout !== undefined ? await this.checkoutRevision(plan.checkout) : null;
        if (revision !== null) {
            this.revisions.set(kind, revision);
        }
        await this.writeMarker(target, {
            versions: { [nativeProgramOf(kind)]: plan.version },
            version: plan.version,
            source: plan.source,
            ...(plan.stubsCommit === undefined ? {} : { stubs: plan.stubsCommit }),
            executable: plan.executable,
            ...(revision === null ? {} : { revision })
        });
    }

    private async writeMarker(target: string, marker: Marker): Promise<void> {
        await writeFile(join(target, MARKER), `${JSON.stringify({ ...marker, installedAt: (this.options.now ?? Date.now)() })}\n`);
    }

    /* The new install becomes the one in use and the one it replaces the one to go back to; anything older goes. */
    private async switchTo(kind: CatalogKind, id: string): Promise<void> {
        const selection = await this.readSelection(kind);
        const before = (await this.refresh(kind)).current;
        // A build of a checkout runs the checkout's own program, so an earlier build of it is nothing to go back to.
        const replaced = selection === null || selection.current === id || before === null || (id === DEV && before.marker.source === 'dev');
        const previous = replaced ? selection?.previous : selection.current;
        await this.select(kind, { current: id, ...(previous === undefined || previous === id ? {} : { previous }) });
        await this.prune(kind);
        await this.store.collect(() => this.referencedSets());
    }

    private async select(kind: CatalogKind, selection: Selection): Promise<void> {
        const file = join(this.directoryOf(kind), SELECTION);
        const partial = `${file}.partial`;
        await writeFile(partial, `${JSON.stringify(selection)}\n`);
        await rename(partial, file);
        await this.refresh(kind);
    }

    /* Removes the installs other than the one in use and the one to go back to, and the stubs neither of them reads. */
    private async prune(kind: CatalogKind): Promise<void> {
        const { current, previous } = this.known.get(kind) ?? { current: null, previous: null };
        const kept = new Set([current?.id, previous?.id]);
        const versions = join(this.directoryOf(kind), VERSIONS);
        for (const id of await readdir(versions).catch(() => [] as string[])) {
            if (!kept.has(id)) {
                await this.removeInstallFolder(join(versions, id));
            }
        }
        if (!kept.has(LEGACY)) {
            for (const entry of LEGACY_ENTRIES) {
                await rm(join(this.directoryOf(kind), entry), { recursive: true, force: true });
            }
        }
        if (isNativeKind(kind) && nativeHasStubs(kind)) {
            const read = new Set([current?.marker.stubs, previous?.marker.stubs]);
            const stubs = join(nativeStorageOf(this.directoryOf(kind)), 'stubs');
            for (const commit of await readdir(stubs).catch(() => [] as string[])) {
                if (!read.has(commit.replace(/\.partial$/, ''))) {
                    await rm(join(stubs, commit), { recursive: true, force: true });
                }
            }
        }
    }

    private async build(kind: NativeKind, plan: NativePlan, push: (line: string) => void): Promise<void> {
        const env = { PATH: toolchainPath() };
        let code: number;
        try {
            code = await this.run({ command: cargoCommand(), args: ['build', '--release', '--locked'], cwd: plan.checkout!, env }, push);
        } catch {
            throw new Error(`cargo is not installed, and the ${nativeTitleOf(kind)} server is built with it when Ruimte runs from a checkout`);
        }
        if (code !== 0) {
            throw new Error(`cargo build exited with code ${code}`);
        }
    }
}

/* A read of a folder that is not there is an empty folder; any other failure stops the caller. */
function ignoreMissing(error: unknown): string[] {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return [];
    }

    throw error;
}

/* A `node_modules` that is missing or a real folder is no link; any other failure stops the caller. */
function ignoreNotALink(error: unknown): null {
    const code = (error as NodeJS.ErrnoException).code;

    if (code === 'ENOENT' || code === 'EINVAL') {
        return null;
    }

    throw error;
}
