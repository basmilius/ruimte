import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { CodedError } from '@adecore/agents';
import { narrowerMode, launchEnv, storedAccount, type AccountLaunches, type CliMcpServer } from '@adecore/agents/providers';
import { SingleFlight } from '@adecore/utils/async';
import type { AgentInfo, AgentKind, AgentLaunch, ContextSource, RuntimeMode, SessionInfo } from '@ruimte/contracts';
import type { AgentStore } from '../agents/agent-store.ts';
import { codexIndexIn } from '../agents/codex-title.ts';
import { borrowedHook, endsTurn, modeOfHook, normalizeHook, requestOfHook, settleWaiting } from '../agents/hooks.ts';
import { bestEffort } from '../best-effort.ts';
import { ClientSinks } from '../client-sinks.ts';
import { contextHint, toolsNote } from '../context/context-note.ts';
import { errorText } from '../error-text.ts';
import {
    DEFAULT_RUNTIME_MODE,
    freshCommand,
    launchedMode,
    resumeCommand,
    resumeOrFreshCommand,
    terminalCommand,
    type LaunchProviders
} from '../providers/launch.ts';
import { defaultShell, defaultShellArgs, gitBash, shellName, type PtyAdapter } from '../pty/pty.ts';
import { TERMINAL_TOKEN_VARIABLE, ruimteCliMcp } from '../ruimte-mcp.ts';
import { shellQuoteAlways } from '../shell-quote.ts';
import { countUsage } from '../stats/usage-stats.ts';
import type { SessionEvent, SessionSink } from '../wire.ts';
import { readSessionNote, type SessionNote } from './session-note.ts';
import { Session } from './session.ts';
import { reopenShellEditor, type ShellEditorAddress } from './shell-editor.ts';
import type { ShellEnvironment } from './shell-integration.ts';
import { ShellPrompt } from './shell-prompt.ts';
import type { SessionSnapshot, SnapshotStore } from './snapshot-store.ts';
import { startShell, type RunningShell } from './start-shell.ts';
import { isTerminalReply } from './terminal-replies.ts';

type SessionErrorCode =
    | 'session-exists'
    | 'session-not-found'
    | 'session-exited'
    | 'spawn-failed'
    | 'agent-not-found'
    | 'agent-live'
    | 'agent-resuming'
    | 'shell-busy'
    | 'login-unavailable'
    | 'client-shell-command'
    | 'git-bash-missing';

/*
 * How long a typed resume has to produce a live agent before another one is allowed. A CLI that is
 * not installed prints "command not found" and reports nothing, and that session must stay retryable.
 */
const RESUME_GRACE_MS = 15_000;

// How long the daemon going down waits for its terminals' kills; a taskkill takes well under a second.
const KILL_SETTLE_LIMIT_MS = 3_000;

// How long after `handOver` a stop still counts as the one it announced; a stop that never came must not keep shells a later quit ends.
const HAND_OVER_MS = 60_000;

/* What a fresh screen says before the shell prints anything: the linked context, then what was left for this node while it did not exist. */
function motdOf(hint: string | null, notices: readonly string[]): string | undefined {
    const lines = [...(hint === null ? [] : [hint]), ...notices];
    return lines.length === 0 ? undefined : lines.join('\n');
}

export class SessionError extends CodedError<SessionErrorCode> {}

function sizeOf(session: Session): { cols: number; rows: number } {
    return { cols: session.cols, rows: session.rows };
}

/*
 * Git Bash reads a native program's `/init` as a path under its own root. This assignment keeps one prompt
 * from that. It reaches the agent, whose own commands need the conversion, so it names the start of this
 * prompt and never `*`: the value is a list of prefixes, split on `;`, so only the first piece goes in.
 */
function keepingFromPathConversion(prompt: string): string {
    return `MSYS2_ARG_CONV_EXCL=${shellQuoteAlways((prompt.split(/[;\n]/)[0] ?? prompt).slice(0, 64))}`;
}

/* Whether two agent records say the same thing; `updatedAt` moves on every hook and says nothing by itself. */
function sameAgent(current: AgentInfo | null, next: AgentInfo | null): boolean {
    if (current === null || next === null) {
        return current === next;
    }
    return Bun.deepEquals({ ...current, updatedAt: 0 }, { ...next, updatedAt: 0 });
}

interface CreateSessionOptions {
    sessionId: string;
    cols: number;
    rows: number;
    cwd?: string;
    shell?: string;
    command?: string;
    // An agent CLI to start instead of a plain command; the daemon builds the line it types.
    agent?: AgentLaunch;
    // Not on the wire; lets a test skip the login flag so the user's profile stays out of the output.
    args?: string[];
    // Not on the wire: a launch's command, handed to the shell as its argument so the session ends with it.
    exec?: string;
    // Not on the wire: variables on top of the daemon's own, which a launch sets.
    env?: Record<string, string>;
    // Not on the wire: what the launch behind this session has to know again after a restart of the daemon.
    run?: string;
    // Not on the wire: starts on an empty screen instead of the last one of this id.
    fresh?: boolean;
    // Not on the wire: a session no node stands for, opened for one client, such as a login. Its command
    // is the daemon's own and never held, it ends when that client leaves, and Processes names it `label`.
    forClient?: ClientSession;
}

interface ClientSession {
    clientId: string;
    label: string;
}

export interface SessionManagerOptions {
    adapter: PtyAdapter;
    shellEnvironment?: ShellEnvironment;
    snapshots?: SnapshotStore;
    agents?: AgentStore;
    env?: Record<string, string | undefined>;
    // Where the CLIs' hooks POST to; without it no hook variables reach the shell.
    hookUrl?: string;
    // Where an agent reads its linked context, with Ruimte's MCP server beside it; the hook token doubles as its bearer.
    contextUrl?: string;
    // What a session may read the moment it starts; a shell with links gets one line about the CLI above its first prompt.
    contextFor?: (sessionId: string) => ContextSource[];
    // The prompt an agent node was made with, taken once: the CLI starts on it instead of on an empty turn.
    firstPrompt?: (sessionId: string) => Promise<string | null>;
    // Messages another node left for this one before it started, taken once and shown above the first prompt.
    firstNotices?: (sessionId: string) => string[];
    // How deep a session sits in a chain of agents, which decides what the note about the tools offers its CLI.
    depthOf?: (sessionId: string) => number;
    standalone?: (sessionId: string) => boolean;
    // Whether computer use is on for this machine, which is when the note names the `computer_*` tools.
    computerUse?: () => boolean;
    /* Whether agents may reach the machine's other open projects, read when a terminal agent starts. */
    reachOpenProjects?: () => boolean;
    /* The folder a Claude terminal keeps its memory in; undefined leaves it to the CLI. Read when it starts. */
    memoryFolder?: (sessionId: string) => string | undefined;
    // Lets a test move the clock the resume guard reads.
    now?: () => number;
    // Where Claude Code's own name for a session is read from the transcript its hooks point at.
    claudeTitles?: { forTranscript(path: string): Promise<string | null> };
    // Where the Codex TUI's own name for a thread is read, by the thread id its hooks carry, in the index of the home it runs under.
    codexTitles?: { forThread(threadId: string, index?: string): Promise<string | null> };
    // Which commands a person on this machine let a shell type; a test about something else passes `OPEN_BOUNDS` (`open-bounds-test-helpers.ts`).
    commands: CommandGate;
    // The widest mode the agent of this node may start in, whatever the node says; null for no limit.
    modeCeiling: (sessionId: string) => RuntimeMode | null;
    // The widest mode a person gave a node no agent opened, which an edit of the project file cannot
    // widen; null for no limit. Asked only where `modeCeiling` has none.
    personMode?: (sessionId: string) => RuntimeMode | null;
    // Refuses a directory this node may not start in, asked right before every spawn.
    checkCwd: (sessionId: string, cwd: string) => Promise<void>;
    // The accounts a launch may name; without them only a CLI's default account starts.
    accounts?: AccountLaunches;
    // The account a first launch takes, given the one it named: the project's choice, else the top account of the CLI. Throws to refuse it.
    openingAccount?: (sessionId: string, kind: AgentKind, named: string | undefined) => string | undefined;
    // The CLIs this machine offers, which say how a launch or resume line is built; a CLI that has to ask its binary first is awaited before a line is built.
    providers: LaunchProviders & { kinds(): readonly AgentKind[] };
    // Lets a test pose as Windows, where a session that types a line needs Git Bash.
    platform?: string;
    findGitBash?: () => string | null;
    // The shell a person works in on Windows, which a line the daemon typed in Git Bash hands back to.
    personShell?: () => string;
}

export interface CommandGate {
    /* May settle later, while an approval from before the cwd was bound moves to this cwd on disk. */
    approved(sessionId: string, command: string, cwd: string): boolean | Promise<boolean>;
    approve(sessionId: string, command: string, cwd: string): Promise<void>;
}

// How often a hook of a turn in flight may look for a name the session does not have yet.
const TITLE_READ_INTERVAL_MS = 5_000;
// Codex names a thread up to 90 seconds after it started, often after a short turn already ended and
// no hook is coming until the next prompt; a session without a name looks again this often, this many times.
const TITLE_RETRY_MS = 15_000;
const TITLE_RETRIES = 6;

export type HookResult = 'applied' | 'ignored' | 'unknown-token';

/* `before-kill` comes while the tree is still whole, so a watcher can see what was in it; `changed` after it moved. */
type ProcessChangePhase = 'before-kill' | 'changed';

export class SessionManager {
    private readonly adapter: PtyAdapter;
    private readonly shellEnvironment: ShellEnvironment | undefined;
    private readonly snapshots: SnapshotStore | null;
    private readonly agents: AgentStore | null;
    private readonly env: Record<string, string | undefined>;
    private readonly sessions = new Map<string, Session>();
    private readonly lifecycleListeners = new Set<(session: Session, phase: 'created' | 'closed') => void>();
    private readonly creating = new SingleFlight<SessionInfo>();
    private readonly sinks = new ClientSinks();
    private readonly screenWatchers = new Map<string, Set<(sessionId: string) => void>>();
    private readonly observers = new Set<SessionSink>();
    private readonly exitListeners = new Set<(sessionId: string, exitCode: number) => void>();
    private readonly turnEndListeners = new Set<(sessionId: string) => void>();
    private readonly tokens = new Map<string, string>();
    // Ids whose kill is in flight: the exit that follows removes the session instead of parking it.
    private readonly killing = new Set<string>();
    // A snapshot pass that took a screen before its node was deleted must not write the file back.
    private readonly deleted = new WeakSet<Session>();
    // When a resume was typed into a session, until its agent reports in; the guard against typing a second one.
    private readonly resuming = new Map<string, number>();
    // Per session, the agents (main and subagents) whose question or approval still waits on the person.
    private readonly waiting = new Map<string, ReadonlySet<string>>();
    // The sessions that live for one client, by session id; nothing else would ever end them.
    private readonly clientSessions = new Map<string, ClientSession>();
    // What a session needs beside itself to go on under the next daemon.
    private readonly carried = new WeakMap<Session, { editor: ShellEditorAddress | null; run: string | null }>();
    // Until when a stop makes way for the next daemon, so its shells are let go and not ended.
    private handOverUntil = 0;
    private readonly now: () => number;
    private readonly claudeTitles: SessionManagerOptions['claudeTitles'] | null;
    private readonly codexTitles: SessionManagerOptions['codexTitles'] | null;
    private readonly titleRetries = new Map<string, { timer: ReturnType<typeof setTimeout> | null; count: number }>();
    // When each session last looked for its name, so the tool hooks of a busy turn do not all read.
    private readonly titleReadAt = new Map<string, number>();
    readonly hookUrl: string | null;
    readonly contextUrl: string | null;
    private readonly contextFor: (sessionId: string) => ContextSource[];
    private readonly firstPrompt: (sessionId: string) => Promise<string | null>;
    private readonly firstNotices: (sessionId: string) => string[];
    private readonly depthOf: (sessionId: string) => number;
    private readonly standalone: (sessionId: string) => boolean;
    private readonly computerUse: () => boolean;
    private readonly reachOpenProjects: () => boolean;
    private readonly memoryFolder: (sessionId: string) => string | undefined;
    private readonly commands: CommandGate;
    private readonly modeCeiling: (sessionId: string) => RuntimeMode | null;
    private readonly personMode: (sessionId: string) => RuntimeMode | null;
    private readonly checkCwd: (sessionId: string, cwd: string) => Promise<void>;
    private readonly accounts: AccountLaunches | null;
    private readonly openingAccount: (sessionId: string, kind: AgentKind, named: string | undefined) => string | undefined;
    private readonly providers: SessionManagerOptions['providers'];
    private readonly platform: string;
    private readonly findGitBash: () => string | null;
    private readonly personShell: () => string;
    // Told when the process tree of a session is about to change or just did: the end of a turn, an exit, a kill.
    onProcessChange: ((sessionId: string, phase: ProcessChangePhase) => void) | null = null;
    // Told at every accepted hook of a session, also one that changes nothing about its agent.
    onAgentHeard: ((sessionId: string) => void) | null = null;
    // Whether the process monitor found the agent of a session gone while its status still says it runs.
    isAgentGone: (sessionId: string) => boolean = () => false;
    // Whether a shell holds its terminal's foreground; null when that cannot be told.
    holdsForeground: (pid: number) => Promise<boolean | null> = () => Promise.resolve(null);

    constructor(options: SessionManagerOptions) {
        this.shellEnvironment = options.shellEnvironment;
        this.adapter = options.adapter;
        this.snapshots = options.snapshots ?? null;
        this.agents = options.agents ?? null;
        this.env = options.env ?? process.env;
        this.hookUrl = options.hookUrl ?? null;
        this.contextUrl = options.contextUrl ?? null;
        this.contextFor = options.contextFor ?? (() => []);
        this.firstPrompt = options.firstPrompt ?? (() => Promise.resolve(null));
        this.firstNotices = options.firstNotices ?? (() => []);
        this.depthOf = options.depthOf ?? (() => 0);
        this.standalone = options.standalone ?? (() => false);
        this.computerUse = options.computerUse ?? (() => false);
        this.reachOpenProjects = options.reachOpenProjects ?? (() => false);
        this.memoryFolder = options.memoryFolder ?? (() => undefined);
        this.now = options.now ?? Date.now;
        this.claudeTitles = options.claudeTitles ?? null;
        this.codexTitles = options.codexTitles ?? null;
        this.commands = options.commands;
        this.modeCeiling = options.modeCeiling;
        this.personMode = options.personMode ?? (() => null);
        this.checkCwd = options.checkCwd;
        this.accounts = options.accounts ?? null;
        this.openingAccount = options.openingAccount ?? ((_sessionId, _kind, named) => named);
        this.providers = options.providers;
        this.platform = options.platform ?? process.platform;
        this.findGitBash = options.findGitBash ?? (() => gitBash(this.env));
        this.personShell = options.personShell ?? (() => defaultShell(this.env, this.platform));
    }

    sessionIdForToken(token: string): string | null {
        return this.tokens.get(token) ?? null;
    }

    /* Whether a hook token belongs to a live session, which is what `applyHook` goes on to ask. */
    knows(token: string): boolean {
        const sessionId = this.tokens.get(token);
        return sessionId !== undefined && this.sessions.has(sessionId);
    }

    observe(sink: SessionSink): () => void {
        this.observers.add(sink);
        return () => {
            this.observers.delete(sink);
        };
    }

    subscribe(clientId: string, sink: SessionSink): () => void {
        return this.sinks.subscribe(clientId, sink);
    }

    /* Hears every screen taken for this client, by whatever asked for it (`Session.snapshotFor`). */
    observeScreens(clientId: string, listener: (sessionId: string) => void): () => void {
        let watchers = this.screenWatchers.get(clientId);
        if (watchers === undefined) {
            watchers = new Set();
            this.screenWatchers.set(clientId, watchers);
        }
        watchers.add(listener);
        return () => {
            watchers.delete(listener);
            if (watchers.size === 0 && this.screenWatchers.get(clientId) === watchers) {
                this.screenWatchers.delete(clientId);
            }
        };
    }

    /*
     * One create per id at a time, and every caller shares its outcome. The daemon starts an agent
     * node the moment a tool writes it while a client with that view open mounts it just as fast,
     * and two creates that both pass the check below would spawn two shells, one of them holding
     * the prompt and lost from the map.
     */
    create(options: CreateSessionOptions): Promise<SessionInfo> {
        return this.creating.run(options.sessionId, () => this.createNow(options));
    }

    private async createNow(options: CreateSessionOptions): Promise<SessionInfo> {
        const existing = this.sessions.get(options.sessionId);
        if (existing && !existing.exited) {
            throw new SessionError('session-exists', `Session ${options.sessionId} already exists`);
        }
        const cwd = options.cwd ?? this.env.HOME ?? homedir();
        await this.checkCwd(options.sessionId, cwd);
        const shell = this.shellFor(options);
        const restored = existing
            ? { agent: existing.agent ?? undefined, account: existing.launch?.kind === options.agent?.kind ? existing.launch?.account : undefined }
            : await this.agents?.readRecord(options.sessionId);
        const restoredAgent: AgentInfo | undefined = restored?.agent;
        const ranUnder = restoredAgent?.kind === options.agent?.kind ? restored?.account : undefined;
        // A node of a CLI this daemon does not offer in a terminal (an agent from the ACP registry, a chat-only provider) keeps its shell, and its stored kind, and is told why nothing started.
        const unoffered = options.agent !== undefined && !this.offersTerminal(options.agent.kind) ? options.agent.kind : null;
        const launch = unoffered === null ? this.startingLaunch(options.sessionId, options.agent, restoredAgent !== undefined, ranUnder) : undefined;
        // On the shell and not on the typed line, so a resume and whatever a person types there run under the same account.
        const env = launch ? launchEnv(this.accounts, launch.kind, launch.account, this.env) : this.env;
        if (launch) {
            this.accounts?.launched?.(launch.kind, launch.account);
        }

        let restoredScreen: string | undefined;
        if (existing) {
            // The previous shell of this id ended on its own; its last screen is worth as much as a disk snapshot.
            restoredScreen = options.fresh ? undefined : await existing.serializeScreen();
            this.remove(existing);
        } else if (!options.fresh) {
            restoredScreen = (await this.snapshots?.read(options.sessionId)) ?? undefined;
        }

        const held =
            options.command && options.forClient === undefined && !(await this.commands.approved(options.sessionId, options.command, cwd))
                ? options.command
                : null;
        const startLine = held === null ? (options.command ?? (await this.startLine(options.sessionId, launch, restoredAgent !== undefined))) : undefined;
        const command = startLine === undefined ? undefined : this.handingBack(startLine);
        const { session, editor } = await this.spawn({
            id: options.sessionId,
            shell,
            // Interactive as well as login, so PATH and version managers are what a terminal of this person has.
            args: options.args ?? (options.exec === undefined ? defaultShellArgs(shell) : [...defaultShellArgs(shell), '-i', '-c', options.exec]),
            cwd,
            cols: options.cols,
            rows: options.rows,
            command,
            restoredScreen,
            restoredAgent,
            launch,
            env: options.env ? { ...env, ...options.env } : env
        });
        session.heldCommand = held;
        if (unoffered !== null) {
            session.notice(`Ruimte: ${unoffered} is not available on this machine, so this terminal started without it.`);
        }
        session.handedBack = command !== undefined && this.handsBack();
        this.carried.set(session, { editor, run: options.run ?? null });
        this.sessions.set(session.id, session);
        // A launch runs its command through `exec` and counts as a launch, not as a terminal.
        if (options.exec === undefined) {
            countUsage('terminals.started');
        }
        this.announce(session, 'created');
        this.tokens.set(session.hookToken, session.id);
        if (options.forClient) {
            this.clientSessions.set(session.id, options.forClient);
        }
        this.remember(session);
        this.broadcastListChanged();
        return this.info(session);
    }

    /*
     * Takes over the shells an earlier daemon left running, each with the screen its last snapshot
     * holds and the output that came after it. Runs before a client may ask for a session, which
     * would otherwise start a second shell beside the first. Answers what each launch wrote down.
     */
    async takeOver(): Promise<{ sessionId: string; run: string }[]> {
        const runs: { sessionId: string; run: string }[] = [];

        for (const kept of await this.adapter.kept()) {
            const note = readSessionNote(kept.note);

            // Without its note nobody can reach the shell again, as with one whose daemon went before it could write any.
            if (note === null || this.sessions.has(note.sessionId)) {
                kept.pty.kill('SIGKILL');
                continue;
            }

            const screen = (await this.snapshots?.read(note.sessionId)) ?? undefined;
            const prompt = new ShellPrompt();
            const session = this.sessionOver(
                { pty: kept.pty, prompt, editor: note.editor },
                {
                    id: note.sessionId,
                    shell: note.shell,
                    plainShell: note.plainShell,
                    cwd: note.cwd,
                    cols: kept.cols,
                    rows: kept.rows,
                    hookToken: note.hookToken,
                    launch: note.launch ?? undefined,
                    // A snapshot from before this shell started shows what ran here earlier, as after any restart.
                    restoredScreen: kept.from === 0 ? screen : undefined,
                    takenOver: { createdAt: note.createdAt, screen: kept.from === 0 ? null : (screen ?? null), from: kept.from, agent: note.agent }
                }
            );

            session.reportedMode = note.reportedMode;
            session.heardAt = note.heardAt;
            session.heldCommand = note.heldCommand;
            session.handedBack = note.handedBack;
            this.waiting.set(session.id, new Set(note.waiting));
            this.carried.set(session, { editor: note.editor, run: note.run });
            this.sessions.set(session.id, session);
            this.tokens.set(session.hookToken, session.id);
            this.reopenEditor(note, session);
            this.announce(session, 'created');
            kept.follow();

            if (note.run !== null) {
                runs.push({ sessionId: session.id, run: note.run });
            }
        }

        return runs;
    }

    private reopenEditor(note: SessionNote, session: Session): void {
        if (note.editor === null) {
            return;
        }

        try {
            reopenShellEditor(note.editor, session.pid, session.shellPrompt);
        } catch (e) {
            console.warn(`The prompt of ${session.id} cannot be read until its shell starts again: ${errorText(e)}`);
        }
    }

    /* A launch's own state moved, which the next daemon has to know as well. */
    noteRun(sessionId: string, run: string): void {
        const session = this.sessions.get(sessionId);
        const carried = session === undefined ? undefined : this.carried.get(session);

        if (session !== undefined && carried !== undefined) {
            carried.run = run;
            this.remember(session);
        }
    }

    /* Whether this session goes on when the daemon is replaced; one opened for a single client ends with that client's connection. */
    outlives(sessionId: string): boolean {
        return this.sessions.get(sessionId)?.outlives === true && !this.clientSessions.has(sessionId);
    }

    /* Another daemon comes after this one: a stop within the next minute lets go of every shell that outlives it. */
    handOver(): void {
        this.handOverUntil = this.now() + HAND_OVER_MS;
    }

    /* Whether a stop now is the one `handOver` announced. */
    get handingOver(): boolean {
        return this.now() < this.handOverUntil;
    }

    /*
     * The daemon goes, after its last snapshots. Its shells end with it, unless the next daemon takes
     * them over. A kill on Windows is a taskkill that runs on its own, and one still running when the
     * daemon exits dies with it, leaving the tree it was to end behind.
     */
    async leave(limitMs: number = KILL_SETTLE_LIMIT_MS): Promise<void> {
        const { handingOver } = this;
        await this.endSettled(
            [...this.sessions.values()].filter((session) => !handingOver || !this.outlives(session.id)),
            limitMs
        );
        await this.adapter.release(handingOver ? 'keep' : 'end');
    }

    private remember(session: Session): void {
        if (!session.outlives || session.exited || this.clientSessions.has(session.id)) {
            return;
        }

        const carried = this.carried.get(session);
        const note: SessionNote = {
            sessionId: session.id,
            shell: session.shell,
            plainShell: session.plainShell,
            cwd: session.cwd,
            createdAt: session.createdAt,
            hookToken: session.hookToken,
            launch: session.launch,
            agent: session.agent,
            reportedMode: session.reportedMode,
            heardAt: session.heardAt,
            heldCommand: session.heldCommand,
            handedBack: session.handedBack,
            waiting: [...(this.waiting.get(session.id) ?? [])],
            editor: carried?.editor ?? null,
            run: carried?.run ?? null
        };
        session.remember(JSON.stringify(note));
    }

    /*
     * The shell a session starts in. On Windows one that types a line (an agent, a command, held or not,
     * a launch) runs in Git Bash whatever the person chose, since that line is POSIX.
     */
    private shellFor(options: CreateSessionOptions): string {
        const types = options.command !== undefined || options.agent !== undefined || options.exec !== undefined;
        if (this.platform !== 'win32' || !types) {
            return options.shell ?? this.personShell();
        }
        return this.requireGitBash();
    }

    private requireGitBash(): string {
        const bash = this.findGitBash();
        if (bash === null) {
            throw new SessionError('git-bash-missing', 'Git for Windows is required to start this. Install it from https://gitforwindows.org and try again.');
        }
        return bash;
    }

    private offersTerminal(kind: AgentKind): boolean {
        return this.providers.kinds().includes(kind) && this.providers.get(kind).capabilities.terminal;
    }

    /*
     * The launch a node asked for, with the account it runs under settled. One that names none keeps the
     * account its CLI ran under here before, so a resume finds its transcript; only a first start takes
     * the person's pick for new agents of this CLI, and else the CLI's default account.
     */
    private startingLaunch(sessionId: string, requested: AgentLaunch | undefined, ranBefore: boolean, ranUnder: string | undefined): AgentLaunch | undefined {
        const launch = this.withinCeiling(sessionId, requested);
        if (launch === undefined) {
            return launch;
        }
        if (ranBefore || launch.resume !== undefined) {
            const account = launch.account ?? (ranBefore ? ranUnder : undefined);
            return account === undefined ? launch : { ...launch, account };
        }
        const account = this.openingAccount(sessionId, launch.kind, launch.account);
        return account === undefined ? launch : { ...launch, account };
    }

    /* The launch with its mode narrowed to what the node may have, which a project file cannot widen. */
    private withinCeiling(sessionId: string, launch: AgentLaunch | undefined): AgentLaunch | undefined {
        if (!launch) {
            return launch;
        }
        const ceiling = this.modeCeiling(sessionId);
        if (ceiling !== null) {
            return { ...launch, runtimeMode: narrowerMode(launch.runtimeMode ?? DEFAULT_RUNTIME_MODE, ceiling) };
        }
        const person = this.personMode(sessionId);
        // A resume that names no mode counts as the strictest, as `launchedMode` reads it, so a person's node is never handed more.
        return person === null ? launch : { ...launch, runtimeMode: narrowerMode(launchedMode(launch), person) };
    }

    /*
     * The mode a hook reports, null when it names none. Any process in the shell can post a hook with
     * the token in its environment, so for a node an agent opened it never reports wider than the launch.
     */
    private hookMode(session: Session, kind: AgentKind, permissionMode: string | null): RuntimeMode | null {
        const launched = launchedMode(session.launch);
        const reported = modeOfHook(kind, permissionMode, launched);
        return reported === null || this.modeCeiling(session.id) === null ? reported : narrowerMode(reported, launched);
    }

    /*
     * A person saying yes to the command a session holds: written down first, so the next start of
     * this node types it too, then typed. A second client that says yes as well finds nothing held.
     */
    async runHeld(sessionId: string): Promise<void> {
        const session = this.requireRunning(sessionId);
        const command = session.heldCommand;
        if (command === null) {
            return;
        }
        session.heldCommand = null;
        try {
            await this.commands.approve(sessionId, command, session.cwd);
        } catch (e) {
            session.heldCommand = command;
            throw e;
        }
        this.typeHeld(session, command);
    }

    /* A person's save approved this command for this node and cwd; a session holding exactly that one there types it now. */
    runApproved(sessionId: string, command: string, cwd: string): void {
        const session = this.sessions.get(sessionId);
        if (session && !session.exited && session.heldCommand === command && resolve(session.cwd) === resolve(cwd)) {
            session.heldCommand = null;
            this.typeHeld(session, command);
        }
    }

    private typeHeld(session: Session, command: string): void {
        if (!session.exited) {
            session.write(`${this.handingBack(command)}\n`);
            session.handedBack = this.handsBack();
        }
        this.remember(session);
        this.broadcastListChanged();
    }

    /* Not to WSL: a resume there could not reach the Git Bash of Windows, and the agent runs on Windows anyway. */
    private handsBack(): boolean {
        return this.platform === 'win32' && !['bash', 'wsl'].includes(shellName(this.personShell()));
    }

    /* A line for Git Bash that ends in the person's own shell, so what they get after an agent is what they know. */
    private handingBack(line: string): string {
        if (!this.handsBack()) {
            return line;
        }
        const shell = this.personShell();
        // In a group of its own line, so a closing `&` or comment stays the line's, and bash reads it whole before a program can read the rest from the tty.
        return `{ ${line}\n}; exec ${[shell, ...defaultShellArgs(shell)].map(shellQuoteAlways).join(' ')}`;
    }

    /*
     * What to type for a resume. Git Bash takes the line as it is. PowerShell has no `||` in 5.1 and cmd is another
     * dialect, so there Git Bash runs the line from a file, which needs no quoting, and the prompt returns after.
     */
    private async typedResume(session: Session, line: string): Promise<string> {
        if (this.platform !== 'win32') {
            return line;
        }
        const native = ['pwsh', 'powershell', 'cmd'].includes(shellName(session.shell));
        if (!native && !session.handedBack) {
            session.handedBack = this.handsBack();
            return this.handingBack(line);
        }
        const bash = this.requireGitBash();
        const script = join(tmpdir(), `ruimte-resume-${session.id}.sh`);
        await writeFile(script, line, { mode: 0o600 });
        const shell = native ? session.shell : this.personShell();
        if (shellName(shell) === 'cmd') {
            return `"${bash}" -l "${script}"`;
        }
        return `& '${bash.replaceAll("'", "''")}' -l '${script.replaceAll("'", "''")}'`;
    }

    async applyHook(kind: AgentKind, token: string, body: unknown): Promise<HookResult> {
        const sessionId = this.tokens.get(token);
        const session = sessionId === undefined ? undefined : this.sessions.get(sessionId);
        if (!session) {
            return 'unknown-token';
        }
        const current = session.agent ?? null;
        if (borrowedHook(kind, body, current)) {
            return 'ignored';
        }
        const reported = normalizeHook(body, kind);
        if (!reported) {
            return 'ignored';
        }
        // A subagent that reports under a session of its own is still part of the conversation the person has.
        const outcome =
            reported.subagentId !== null && current !== null && reported.agentSessionId !== current.agentSessionId
                ? { ...reported, agentSessionId: current.agentSessionId, transcriptPath: null }
                : reported;
        const settled = settleWaiting(this.waiting.get(session.id) ?? new Set(), outcome, session.agent?.status ?? null);
        this.waiting.set(session.id, settled.waiting);
        const updatedAt = Date.now();
        session.heardAt = updatedAt;
        this.onAgentHeard?.(session.id);
        const request = requestOfHook(body, updatedAt);
        const requests = (session.agent?.agentSessionId === outcome.agentSessionId ? (session.agent.requests ?? []) : []).filter(
            (entry) => settled.waiting.has(entry.source) && entry.source !== request?.source
        );
        if (request && settled.waiting.has(request.source)) {
            requests.push(request);
        }
        // A name belongs to the conversation it was given in; a new one in the same shell starts without.
        const suggestedTitle = session.agent?.agentSessionId === outcome.agentSessionId ? session.agent.suggestedTitle : undefined;
        const agent: AgentInfo | null =
            settled.status === null
                ? null
                : {
                      kind,
                      agentSessionId: outcome.agentSessionId,
                      transcriptPath: outcome.transcriptPath ?? session.agent?.transcriptPath ?? null,
                      ...(suggestedTitle !== undefined ? { suggestedTitle } : {}),
                      status: settled.status,
                      ...(requests.length > 0 ? { requests } : {}),
                      live: true,
                      updatedAt
                  };
        if (agent !== null) {
            // The CLI is up and speaking for itself, so the resume it answers to is done.
            this.resuming.delete(session.id);
        }
        session.reportedMode = agent === null ? null : (this.hookMode(session, kind, outcome.permissionMode) ?? session.reportedMode);
        await this.setAgent(session, agent);
        this.remember(session);
        if (agent !== null) {
            this.refreshTitle(session, agent);
        }
        if (agent === null || agent.status === 'idle' || agent.status === 'error') {
            this.onProcessChange?.(session.id, 'changed');
        }
        if (endsTurn(outcome)) {
            for (const listener of [...this.turnEndListeners]) {
                listener(session.id);
            }
        }
        return 'applied';
    }

    async resumeAgent(sessionId: string): Promise<void> {
        const session = this.require(sessionId);
        const { kind } = this.resumableAgent(session);
        const typedAt = this.resuming.get(sessionId);
        if (typedAt !== undefined && this.now() - typedAt < RESUME_GRACE_MS) {
            throw new SessionError('agent-resuming', `A resume for ${sessionId} was typed already and its agent has not reported back yet`);
        }
        // Held while the foreground is asked, so a second resume in the meantime is refused as a repeat.
        this.resuming.set(sessionId, this.now());
        let line: string;
        try {
            await this.providers.get(kind).terminal?.prepare?.();
            // The line goes to whatever holds the terminal: a vim or an ssh started after the agent left would take it.
            if ((await this.holdsForeground(session.pid)) === false) {
                throw new SessionError('shell-busy', 'Another program runs in front of the shell; quit it and resume again');
            }
            // Asked again, since the shell or its agent may have moved on while the foreground was asked.
            line = await this.typedResume(session, this.resumeLine(session, this.resumableAgent(session)));
        } catch (e) {
            this.resuming.delete(sessionId);
            throw e;
        }
        session.write(`${line}\n`);
    }

    private resumableAgent(session: Session): AgentInfo {
        if (session.exited) {
            throw new SessionError('session-exited', `Session ${session.id} has ended`);
        }
        if (!session.agent) {
            throw new SessionError('agent-not-found', `Session ${session.id} has no agent to resume`);
        }
        // A CLI that died without a SessionEnd still reads as live; the process monitor is what knows better.
        if (session.agent.live && !this.isAgentGone(session.id)) {
            throw new SessionError('agent-live', `The agent in ${session.id} is still running`);
        }
        return session.agent;
    }

    get(sessionId: string): Session | undefined {
        return this.sessions.get(sessionId);
    }

    live(sessionId: string): Session | undefined {
        const session = this.sessions.get(sessionId);
        return session && !session.exited && !this.deleted.has(session) ? session : undefined;
    }

    observeLifecycle(listener: (session: Session, phase: 'created' | 'closed') => void): () => void {
        this.lifecycleListeners.add(listener);
        return () => this.lifecycleListeners.delete(listener);
    }

    list(): SessionInfo[] {
        return [...this.sessions.values()].map((session) => this.info(session));
    }

    /* What the process monitor judges; `heardAt` stays on this machine and off the wire. */
    processTargets(): { id: string; pid: number; exited: boolean; agent: AgentInfo | null; heardAt: number | null }[] {
        return [...this.sessions.values()].map(({ id, pid, exited, agent, heardAt }) => ({ id, pid, exited, agent, heardAt }));
    }

    async attach(sessionId: string, clientId: string, cols?: number, rows?: number): Promise<{ screen: string; cols: number; rows: number; exited: boolean }> {
        const session = this.require(sessionId);
        const before = sizeOf(session);
        const attached = session.attach(clientId, cols, rows);
        // The attaching client reads the grid from its reply.
        this.sized(session, before, clientId);
        const screen = await attached;
        return { screen, cols: session.cols, rows: session.rows, exited: session.exited };
    }

    /* Hands an attached client the screen anew; false when it is not attached and so follows no output. */
    screenFor(clientId: string, sessionId: string, deliver: (screen: string) => void): boolean {
        const session = this.sessions.get(sessionId);

        if (!session?.isAttached(clientId)) {
            return false;
        }

        session.snapshotFor(clientId, deliver);

        return true;
    }

    detach(sessionId: string, clientId: string): void {
        const session = this.require(sessionId);
        if (!session.isAttached(clientId)) {
            return;
        }
        this.release(session, clientId);
    }

    /* A client that leaves; the sessions opened for it alone go with it, since no node will ever end them. */
    detachAll(clientId: string): void {
        for (const session of this.sessions.values()) {
            if (session.isAttached(clientId)) {
                this.release(session, clientId);
            }
        }
        for (const [sessionId, owner] of [...this.clientSessions]) {
            if (owner.clientId === clientId) {
                void this.kill(sessionId).catch((e: unknown) => console.warn(`Ending ${sessionId} of a client that left failed:`, errorText(e)));
            }
        }
    }

    private release(session: Session, clientId: string): void {
        const before = sizeOf(session);
        session.detach(clientId);
        this.sized(session, before);
    }

    /* What Processes calls a session no node stands for, or null for a node's own. */
    labelOf(sessionId: string): string | null {
        return this.clientSessions.get(sessionId)?.label ?? null;
    }

    /* Input from a client; a keystroke, unlike what its emulator answers by itself, sizes the PTY to that client's node. */
    write(sessionId: string, data: string, clientId?: string): void {
        const session = this.requireRunning(sessionId);
        if (clientId !== undefined && !isTerminalReply(data)) {
            const before = sizeOf(session);
            session.activate(clientId);
            this.sized(session, before);
        }
        session.write(data);
    }

    /* A client's own fit is a claim beside the others. */
    resize(sessionId: string, cols: number, rows: number, clientId: string): void {
        const session = this.require(sessionId);
        const before = sizeOf(session);
        session.claim(clientId, cols, rows);
        this.sized(session, before);
    }

    /* Tells every attached client the grid the PTY moved to, so one that fits another draws this one instead. */
    private sized(session: Session, before: { cols: number; rows: number }, except?: string): void {
        if (session.cols === before.cols && session.rows === before.rows) {
            return;
        }
        for (const clientId of session.attachedClients().filter((id) => id !== except)) {
            this.emit(clientId, { event: 'session.size', payload: { sessionId: session.id, cols: session.cols, rows: session.rows } });
        }
    }

    // Every attached client repaints from the screen the daemon owns, the same way it does after a resync.
    async clear(sessionId: string): Promise<void> {
        const session = this.require(sessionId);
        await session.clear((clientId, screen) => this.emit(clientId, { event: 'session.resync', payload: { sessionId, screen } }));
    }

    async kill(sessionId: string): Promise<void> {
        // A node deleted while its session is still being made ends that session rather than missing it.
        await bestEffort('creating.get', this.creating.get(sessionId));
        const session = this.require(sessionId);
        this.deleted.add(session);
        this.announce(session, 'closed');
        await this.snapshots?.delete(sessionId);
        await this.agents?.delete(sessionId);
        if (session.exited) {
            this.remove(session);
            this.broadcastListChanged();
            return;
        }
        this.onProcessChange?.(sessionId, 'before-kill');
        this.killing.add(sessionId);
        session.kill();
    }

    signal(sessionId: string, signal: 'SIGINT' | 'SIGTERM' | 'SIGKILL'): void {
        const session = this.sessions.get(sessionId);
        if (!session || session.exited) {
            return;
        }
        if (signal === 'SIGKILL') {
            this.onProcessChange?.(sessionId, 'before-kill');
        }
        session.signal(signal);
    }

    /* Hears every session that ends, whoever watches it; a launch learns its exit code here. */
    observeExit(listener: (sessionId: string, exitCode: number) => void): () => void {
        this.exitListeners.add(listener);
        return () => {
            this.exitListeners.delete(listener);
        };
    }

    /* Hears every turn of an agent in a terminal that ended, as its hooks report it. */
    observeTurnEnd(listener: (sessionId: string) => void): () => void {
        this.turnEndListeners.add(listener);
        return () => {
            this.turnEndListeners.delete(listener);
        };
    }

    /*
     * Ends the shell and keeps the session, listed as exited with its last screen, for a child whose
     * parent was stopped: removing it is a person's call, as deleting the node is.
     */
    async end(sessionId: string): Promise<void> {
        await bestEffort('creating.get', this.creating.get(sessionId));
        const session = this.sessions.get(sessionId);
        if (!session || session.exited) {
            return;
        }
        this.onProcessChange?.(sessionId, 'before-kill');
        session.kill();
    }

    /* The screens that changed since the last pass; a quiet session costs nothing, and the final pass takes every change. */
    async snapshotAll(final = false): Promise<SessionSnapshot[]> {
        const result: SessionSnapshot[] = [];
        for (const session of [...this.sessions.values()]) {
            // A session opened for one client is never attached again after that client, so its screen is worth nothing on disk.
            const screen = this.deleted.has(session) || this.clientSessions.has(session.id) ? null : session.changedScreen(final);
            if (screen === null) {
                continue;
            }
            const taken = await screen;
            result.push({
                sessionId: session.id,
                screen: taken.screen,
                deleted: () => this.deleted.has(session),
                saved: () => session.saved(taken.offset),
                unsaved: () => session.markChanged()
            });
        }
        return result;
    }

    /* Lets go of the cells of every terminal at rest. One at a time, since a full one takes some 30 ms and the daemon answers others in between. */
    async packAtRest(): Promise<void> {
        for (const session of [...this.sessions.values()]) {
            if (session.packAtRest()) {
                await new Promise((resolve) => setImmediate(resolve));
            }
        }
    }

    // Ends every shell without touching the snapshots.
    killAll(): void {
        this.endAll([...this.sessions.values()]);
    }

    private endAll(sessions: readonly Session[]): void {
        for (const session of sessions) {
            if (!session.exited) {
                session.kill();
            }
        }
    }

    private async endSettled(sessions: readonly Session[], limitMs: number): Promise<void> {
        this.endAll(sessions);
        const kills = sessions.map((session) => session.killSettled());
        let timer: ReturnType<typeof setTimeout> | undefined;
        const limit = new Promise<void>((resolve) => {
            timer = setTimeout(resolve, limitMs);
        });
        try {
            await Promise.race([Promise.allSettled(kills), limit]);
        } finally {
            clearTimeout(timer);
        }
    }

    private announce(session: Session, phase: 'created' | 'closed'): void {
        for (const listener of this.lifecycleListeners) {
            listener(session, phase);
        }
    }

    private noteFor(sessionId: string): string {
        return toolsNote({
            depth: this.depthOf(sessionId),
            standalone: this.standalone(sessionId),
            terminal: true,
            computer: this.computerUse(),
            reach: this.reachOpenProjects()
        });
    }

    // Restored shells resume after attach; typing here could land in the input of a CLI that is still alive.
    private async startLine(sessionId: string, launch: AgentLaunch | undefined, restored: boolean): Promise<string | undefined> {
        if (!launch || restored) {
            return undefined;
        }
        await this.providers.get(launch.kind).terminal?.prepare?.();
        const note = this.noteFor(sessionId);
        const mcp = this.mcpEndpoint();
        const memoryFolder = this.memoryFolder(sessionId);
        if (launch.resume) {
            return resumeOrFreshCommand(this.providers, launch, launch.resume, note, mcp, memoryFolder);
        }
        // Taken only here: a prompt that is not put on a line is a prompt nobody would ever see.
        const prompt = (await this.firstPrompt(sessionId)) ?? undefined;
        const line = terminalCommand(this.providers, launch, prompt, note, mcp, memoryFolder);

        return this.platform === 'win32' && prompt?.startsWith('/') ? `${keepingFromPathConversion(prompt)} ${line}` : line;
    }

    /*
     * A recorded id may outlive its transcript. Resume only when the transcript exists; providers
     * that expose no path try resume with a fresh launch as the shell fallback.
     */
    private resumeLine(session: Session, agent: AgentInfo): string {
        // A person who started another CLI by hand in this shell is resumed as that CLI, not as the node's.
        const launch: AgentLaunch = session.launch?.kind === agent.kind ? session.launch : { kind: agent.kind };
        const note = this.noteFor(session.id);
        const mcp = this.mcpEndpoint();
        const memoryFolder = this.memoryFolder(session.id);
        if (agent.transcriptPath === null) {
            return resumeOrFreshCommand(this.providers, launch, agent.agentSessionId, note, mcp, memoryFolder);
        }
        if (existsSync(agent.transcriptPath)) {
            return resumeCommand(this.providers, launch, agent.agentSessionId, mcp, memoryFolder);
        }
        return freshCommand(this.providers, launch, note, mcp, memoryFolder);
    }

    /* Ruimte's MCP server for an agent this manager launches, which needs the hook token the session carries as its bearer. */
    private mcpEndpoint(): CliMcpServer | undefined {
        if (this.contextUrl === null || this.hookUrl === null) {
            return undefined;
        }
        return ruimteCliMcp(this.contextUrl, TERMINAL_TOKEN_VARIABLE);
    }

    private async spawn(options: {
        id: string;
        shell: string;
        args: string[];
        cwd: string;
        cols: number;
        rows: number;
        command?: string;
        restoredScreen?: string;
        restoredAgent?: AgentInfo;
        launch?: AgentLaunch;
        env: Record<string, string | undefined>;
    }): Promise<{ session: Session; editor: ShellEditorAddress | null }> {
        const env = Object.fromEntries(Object.entries(options.env).filter((entry): entry is [string, string] => entry[1] !== undefined));
        env.TERM = 'xterm-256color';
        env.COLORTERM = 'truecolor';
        env.RUIMTE_SESSION_ID = options.id;
        const hookToken = randomBytes(24).toString('base64url');
        if (this.hookUrl) {
            env.RUIMTE_HOOK_URL = this.hookUrl;
            env.RUIMTE_HOOK_TOKEN = hookToken;
        }
        if (this.contextUrl) {
            env.RUIMTE_CONTEXT_URL = this.contextUrl;
        }
        if (!options.command && !options.launch && options.args.every((arg) => ['-l', '-i'].includes(arg))) {
            this.shellEnvironment?.(options.shell, env);
        }

        const { id, shell, args, cwd, cols, rows, command } = options;
        let started: RunningShell;

        try {
            started = await startShell(this.adapter, { shell, args, cwd, cols, rows, env, command });
        } catch (e) {
            throw new SessionError('spawn-failed', e instanceof Error ? e.message : `Could not start ${shell}`);
        }

        const name = shellName(shell);
        const session = this.sessionOver(started, {
            id,
            shell: name,
            plainShell: ['sh', 'bash', 'zsh'].includes(name) && args.every((arg) => ['-l', '-i'].includes(arg)) && !command,
            cwd,
            cols,
            rows,
            hookToken,
            launch: options.launch,
            restoredScreen: options.restoredScreen,
            restoredAgent: options.restoredAgent,
            motd: motdOf(contextHint(this.contextFor(id)), this.firstNotices(id))
        });

        return { session, editor: started.editor };
    }

    private sessionOver(
        shell: RunningShell,
        options: Omit<ConstructorParameters<typeof Session>[0], 'pty' | 'shellPrompt' | 'deliver' | 'screenTaken' | 'onExit'>
    ): Session {
        const { id } = options;

        return new Session({
            ...options,
            pty: shell.pty,
            shellPrompt: shell.prompt,
            deliver: (clientId, data) => this.emit(clientId, { event: 'session.output', payload: { sessionId: id, data } }),
            screenTaken: (clientId) => {
                for (const watcher of this.screenWatchers.get(clientId) ?? []) {
                    watcher(id);
                }
            },
            onExit: (exitCode) => this.handleExit(id, exitCode)
        });
    }

    private handleExit(sessionId: string, exitCode: number): void {
        const session = this.sessions.get(sessionId);
        if (!session) {
            return;
        }
        this.announce(session, 'closed');
        for (const clientId of session.attachedClients()) {
            this.emit(clientId, { event: 'session.exit', payload: { sessionId, exitCode } });
        }
        if (this.killing.delete(sessionId)) {
            this.remove(session);
        } else if (session.agent?.live) {
            // The CLI never said goodbye, so it went down with the shell; its session may still resume.
            void this.setAgent(session, { ...session.agent, status: 'exited', live: false, updatedAt: Date.now() });
        }
        this.broadcastListChanged();
        this.onProcessChange?.(sessionId, 'changed');
        for (const listener of [...this.exitListeners]) {
            listener(sessionId, exitCode);
        }
    }

    private async setAgent(session: Session, agent: AgentInfo | null): Promise<void> {
        if (sameAgent(session.agent, agent)) {
            return;
        }
        session.agent = agent;
        this.broadcast({ event: 'session.status', payload: { sessionId: session.id, agent } });
        // Its CLI still reports until the shell ends, and the record of a deleted node stays gone.
        if (this.deleted.has(session)) {
            return;
        }
        try {
            if (agent) {
                await this.agents?.write(session.id, agent, session.launch?.kind === agent.kind ? session.launch.account : undefined);
            } else {
                await this.agents?.delete(session.id);
            }
        } catch (e) {
            console.error(`Agent record for ${session.id} failed:`, errorText(e));
        }
    }

    /* How the CLI of this agent is asked for its own name, or null for a CLI that writes none down. */
    private titleReader(session: Session, agent: AgentInfo): (() => Promise<string | null>) | null {
        const claude = this.claudeTitles;
        const codex = this.codexTitles;
        const path = agent.transcriptPath;
        const threadId = agent.agentSessionId;
        const source = this.providers.get(agent.kind).subagentSource;
        // The hooks name the transcript, which already sits in the folder of the account the CLI runs under.
        if (source === 'claude-transcript' && claude && path !== null) {
            return () => claude.forTranscript(path);
        }
        if (source === 'codex-thread' && codex && threadId !== null) {
            if (this.accounts === null) {
                return () => codex.forThread(threadId);
            }
            // A CLI started by hand in a shell opened for another CLI runs under the default account.
            const home = this.accounts.homeFolder(agent.kind, session.launch?.kind === agent.kind ? session.launch.account : undefined);
            return home === null ? null : () => codex.forThread(threadId, codexIndexIn(home));
        }
        return null;
    }

    /*
     * Looks for the name the CLI wrote down. Not awaited by the hook, which the CLI waits on: the
     * first read of a long resumed transcript is not free. A turn that ends is always worth a look, a
     * hook in the middle of one only while there is no name yet and not too often. A look that finds
     * nothing tries again a few times, since the name may land after the last hook of a short turn.
     */
    private refreshTitle(session: Session, agent: AgentInfo, retry = false): void {
        const read = this.titleReader(session, agent);
        if (read === null) {
            return;
        }
        const now = this.now();
        const last = this.titleReadAt.get(session.id);
        if (!retry) {
            // A hook starts the retries over, so every prompt gets the whole window to be named in.
            const pending = this.titleRetries.get(session.id);
            if (pending) {
                pending.count = 0;
            }
            if (agent.status === 'running' && (agent.suggestedTitle !== undefined || (last !== undefined && now - last < TITLE_READ_INTERVAL_MS))) {
                return;
            }
        }
        this.titleReadAt.set(session.id, now);
        void bestEffort(
            'read the session title',
            read().then((title) => {
                const current = session.agent;
                if (this.sessions.get(session.id) !== session || current === null || current.agentSessionId !== agent.agentSessionId) {
                    return;
                }
                if (title === null) {
                    if (current.suggestedTitle === undefined) {
                        this.retryTitle(session);
                    }
                    return;
                }
                this.titleRetries.delete(session.id);
                if (current.suggestedTitle === title) {
                    return;
                }
                return this.setAgent(session, { ...current, suggestedTitle: title });
            })
        );
    }

    private retryTitle(session: Session): void {
        const pending = this.titleRetries.get(session.id) ?? { timer: null, count: 0 };
        this.titleRetries.set(session.id, pending);
        if (pending.timer !== null || pending.count >= TITLE_RETRIES) {
            return;
        }
        pending.count += 1;
        pending.timer = setTimeout(() => {
            pending.timer = null;
            const agent = session.agent;
            if (this.sessions.get(session.id) === session && agent !== null && agent.live && agent.suggestedTitle === undefined) {
                this.refreshTitle(session, agent, true);
            }
        }, TITLE_RETRY_MS);
        pending.timer.unref?.();
    }

    private remove(session: Session): void {
        this.sessions.delete(session.id);
        this.resuming.delete(session.id);
        this.waiting.delete(session.id);
        this.clientSessions.delete(session.id);
        this.titleReadAt.delete(session.id);
        const retry = this.titleRetries.get(session.id);
        if (retry?.timer) {
            clearTimeout(retry.timer);
        }
        this.titleRetries.delete(session.id);
        this.tokens.delete(session.hookToken);
        session.dispose();
    }

    private require(sessionId: string): Session {
        const session = this.sessions.get(sessionId);
        if (!session) {
            throw new SessionError('session-not-found', `No session ${sessionId}`);
        }
        return session;
    }

    private requireRunning(sessionId: string): Session {
        const session = this.require(sessionId);
        if (session.exited) {
            throw new SessionError('session-exited', `Session ${sessionId} has ended`);
        }
        return session;
    }

    private info(session: Session): SessionInfo {
        return {
            sessionId: session.id,
            cwd: session.cwd,
            pid: session.pid,
            cols: session.cols,
            rows: session.rows,
            createdAt: session.createdAt,
            attached: session.attachedCount,
            exited: session.exited,
            ...(session.exitCode !== null ? { exitCode: session.exitCode } : {}),
            agent: session.agent,
            ...(session.heldCommand !== null ? { heldCommand: session.heldCommand } : {}),
            ...this.accountOf(session),
            shell: shellName(session.handedBack ? this.personShell() : session.shell)
        };
    }

    private accountOf(session: Session): { account?: string } {
        const launch = session.launch;
        const account = launch === null ? undefined : storedAccount(launch.kind, launch.account);
        return account === undefined ? {} : { account };
    }

    private emit(clientId: string, event: SessionEvent): void {
        this.sinks.to(clientId, event);
    }

    private broadcastListChanged(): void {
        this.broadcast({ event: 'session.list-changed', payload: {} });
    }

    private broadcast(event: SessionEvent): void {
        this.sinks.emit(event);
        for (const observer of this.observers) {
            observer(event);
        }
    }
}
