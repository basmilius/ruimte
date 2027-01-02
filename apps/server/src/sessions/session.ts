import { SENT_SCROLLBACK_LINES, terminalCwdScreenSize, type AgentInfo, type AgentLaunch, type RuntimeMode } from '@ruimte/contracts';
import type { PtyProcess } from '../pty/pty.ts';
import { KEPT_SCROLLBACK_LINES, LiveScreen, type PackedScreen } from './live-screen.ts';
import { ParsedOffset, parserAtRest } from './parsed-offset.ts';
import type { ShellPrompt } from './shell-prompt.ts';

// Bundle sustained output into roughly one frame per animation frame; idle output goes immediately.
const OUTPUT_TICK_MS = 16;

// A shell that traps SIGHUP would otherwise keep a killed session alive forever.
const KILL_ESCALATION_MS = 2000;

// A screen that keeps changing waits for a snapshot pass that finds it quiet, but never more passes than
// this: a busy screen still reaches the disk every third pass of 10 seconds, so a crash loses at most 30.
const SNAPSHOT_BUSY_PASSES = 2;

// Snapshot passes, one every 10 seconds, a terminal rests before its screen is packed: a minute once its shell
// ended, and five while it runs, so one that prints now and then is rebuilt at most once in that time.
const PACK_ENDED_PASSES = 6;
const PACK_RUNNING_PASSES = 30;

// How much output may come in before the process hears how far the screen got; a message per read would cost more than the read.
const READ_REPORT_BYTES = 32 * 1024;

export const RESTORED_TEXT = '[session restored, previous shell ended]';
const RESTORED_MARKER = `\r\n\x1b[2m${RESTORED_TEXT}\x1b[0m\r\n`;

/* What Ruimte itself puts on a screen, line by line, so it never reads as output of the shell. */
function dimmed(text: string): string {
    return text
        .split('\n')
        .map((line) => `\x1b[2m${line}\x1b[0m\r\n`)
        .join('');
}

interface SessionOptions {
    id: string;
    // The name of the shell's program, not its path.
    shell: string;
    plainShell: boolean;
    cwd: string;
    cols: number;
    rows: number;
    pty: PtyProcess;
    shellPrompt: ShellPrompt;
    // Screen text of a previous life of this id; shown above the fresh shell with the restored marker.
    restoredScreen?: string;
    // The agent a previous life of this id ran; offered for resume, never started on its own.
    restoredAgent?: AgentInfo;
    // For a shell an earlier daemon started: what the output it repeats goes on from.
    takenOver?: TakenOver;
    // The CLI this session was opened for, kept so a resume that cannot work can still launch it.
    launch?: AgentLaunch;
    // Shown dimmed above the first prompt, for what the shell cannot tell on its own (the linked context).
    motd?: string;
    hookToken: string;
    deliver(clientId: string, data: string): void;
    /* A screen was taken for this client, so whatever it still holds back of this session's output is in it. */
    screenTaken(clientId: string): void;
    onExit(exitCode: number): void;
}

interface TakenOver {
    createdAt: number;
    /* The last snapshot, which holds the output of this shell up to `from`. */
    screen: string | null;
    from: number;
    agent: AgentInfo | null;
}

/* A screen for the snapshot file, and how much of the shell's output it holds. */
export interface ScreenSnapshot {
    screen: string;
    offset: number;
}

interface ClientStream {
    // Output not sent yet; while a snapshot is on its way, the output that follows its screen.
    buffered: string;
    snapshot: PendingSnapshot | null;
}

interface AskedScreen {
    take(): string;
    // For a marker whose screen nobody needs any more: a later marker of the same client takes it.
    drop(): void;
}

interface PendingSnapshot {
    // The screen is taken at the last marker, so every caller gets one that holds what came before its own call.
    markers: number;
    waiters: Array<(screen: string) => void>;
}

export class Session {
    readonly shellPrompt: ShellPrompt;
    readonly shell: string;
    readonly plainShell: boolean;
    readonly id: string;
    readonly cwd: string;
    readonly pid: number;
    readonly createdAt: number;
    cols: number;
    rows: number;
    exitCode: number | null = null;
    // What a hook POST must carry to speak for this session; only the shell's environment knows it.
    readonly hookToken: string;
    readonly launch: AgentLaunch | null;
    agent: AgentInfo | null;
    // The permission mode the CLI's hooks last reported, which outranks the launch: a person can switch it in the TUI.
    reportedMode: RuntimeMode | null = null;
    // When the last accepted hook came in, also one that changed nothing in `agent` and so reached no client and no disk.
    heardAt: number | null = null;
    // A command from a project file the shell started without, until a person on this machine says yes to it.
    heldCommand: string | null = null;
    // On Windows: a line typed in Git Bash ended in the shell of the person, so this session no longer reads POSIX.
    handedBack = false;
    // Cells while anybody uses this terminal, text once nobody has for a while. Everything reaches it through `screen`.
    private held: LiveScreen | PackedScreen;
    private readonly pty: PtyProcess;
    private readonly deliver: (clientId: string, data: string) => void;
    private readonly screenTaken: (clientId: string) => void;
    private readonly onExit: (exitCode: number) => void;
    private readonly clients = new Map<string, ClientStream>();
    // The grid each client last fitted its node to; the PTY takes the one of the client active last.
    private readonly claims = new Map<string, { cols: number; rows: number }>();
    // A disposed terminal never calls back, so `dispose` runs whatever still waits on the parser itself.
    private readonly parsedWaiters = new Set<() => void>();
    // Every change to the screen, counted, so a screen taken twice with no change between is one serialization.
    private changes = 0;
    // `changes` when the snapshot file last took the screen; -1 for never, or a write that failed.
    private savedChanges = -1;
    // `changes` as the previous snapshot pass found it, and how many passes in a row found it moving.
    private seenChanges = -1;
    private busyPasses = 0;
    // The last screen serialized, kept only while another marker may still ask for it.
    private lastScreen: { changes: number; scrollback: number; screen: string } | null = null;
    private screensAsked = 0;
    // Every use of the cells, counted; what the previous pass found, and how many passes in a row found no other.
    private uses = 0;
    private seenUses = -1;
    private restingPasses = 0;
    // `uses` when the cells turned out not to fit in text, which stays so until they are used again.
    private unpackable = -1;
    private restoring = false;
    private flushTimer: ReturnType<typeof setTimeout> | null = null;
    private lastOutputAt: number | null = null;
    private killTimer: ReturnType<typeof setTimeout> | null = null;
    private readonly parsed: ParsedOffset;
    private reportedAt: number;
    // Bytes of one UTF-8 character can straddle two PTY reads; the streaming decoder keeps the tail.
    private readonly decoder = new TextDecoder('utf-8', { fatal: false });

    constructor(options: SessionOptions) {
        this.shell = options.shell;
        this.plainShell = options.plainShell;
        this.shellPrompt = options.shellPrompt;
        this.pty = options.pty;
        this.pid = options.pty.pid;
        this.id = options.id;
        this.cwd = options.cwd;
        this.cols = options.cols;
        this.rows = options.rows;
        this.createdAt = options.takenOver?.createdAt ?? Date.now();
        this.deliver = options.deliver;
        this.screenTaken = options.screenTaken;
        this.onExit = options.onExit;
        this.hookToken = options.hookToken;
        this.launch = options.launch ?? null;
        this.agent = options.takenOver?.agent ?? (options.restoredAgent ? { ...options.restoredAgent, live: false } : null);
        this.parsed = new ParsedOffset(options.takenOver?.from ?? 0);
        this.reportedAt = this.parsed.total;

        const earlier = options.takenOver?.screen ?? options.restoredScreen;
        const restoredSize = earlier === undefined ? null : terminalCwdScreenSize(earlier);
        this.restoring = restoredSize !== null;
        const screen = new LiveScreen(restoredSize?.cols ?? options.cols, restoredSize?.rows ?? options.rows);
        const { terminal } = screen;
        this.held = screen;
        if (earlier !== undefined) {
            // A shell that went on needs no marker: what follows continues the same screen.
            terminal.write(earlier === options.takenOver?.screen ? earlier : `${earlier}\r\n\x1b]7;unknown\x07${RESTORED_MARKER}`, () => {
                this.restoring = false;
                terminal.resize(this.cols, this.rows);
                this.reshaped();
            });
        }
        if (options.motd) {
            // Written to the screen only, never to the PTY: the shell has not read a byte yet and must not.
            terminal.write(dimmed(options.motd));
        }

        this.pty.onData((bytes) => this.receive(bytes));
        this.pty.onExit((exitCode) => this.handleExit(exitCode));
    }

    /* Whether the shell goes on when this daemon is replaced. */
    get outlives(): boolean {
        return this.pty.outlives;
    }

    /* What the next daemon needs to take this shell over. */
    remember(note: string): void {
        this.pty.remember(note);
    }

    get exited(): boolean {
        return this.exitCode !== null;
    }

    get attachedCount(): number {
        return this.clients.size;
    }

    isAttached(clientId: string): boolean {
        return this.clients.has(clientId);
    }

    attachedClients(): string[] {
        return [...this.clients.keys()];
    }

    /*
     * The screen with all its scrollback, once the emulator has parsed everything fed so far. A screen
     * for a client comes from `snapshotFor` only.
     */
    serializeScreen(): Promise<string> {
        if (!(this.held instanceof LiveScreen)) {
            return Promise.resolve(new TextDecoder().decode(this.held.text));
        }
        const asked = this.askScreen(KEPT_SCROLLBACK_LINES);
        return new Promise((resolve) => this.whenParsed(() => resolve(asked.take())));
    }

    /*
     * The screen for the snapshot file, or null when nothing changed since the last one was taken. A
     * screen still changing since the previous pass waits for a quiet one, up to `SNAPSHOT_BUSY_PASSES`;
     * the final pass takes every change.
     */
    changedScreen(final = false): Promise<ScreenSnapshot> | null {
        if (this.changes === this.savedChanges) {
            return null;
        }
        if (!final && this.changes !== this.seenChanges && this.busyPasses < SNAPSHOT_BUSY_PASSES) {
            this.seenChanges = this.changes;
            this.busyPasses += 1;
            return null;
        }
        this.savedChanges = this.changes;
        this.seenChanges = this.changes;
        this.busyPasses = 0;
        const offset = this.parsed.mark();
        const { held } = this;

        // Only a screen whose parser was at rest is ever packed.
        if (!(held instanceof LiveScreen)) {
            return this.serializeScreen().then((screen) => ({ screen, offset: offset(true) }));
        }

        const asked = this.askScreen(KEPT_SCROLLBACK_LINES);

        return new Promise((resolve) => this.whenParsed(() => resolve({ screen: asked.take(), offset: offset(parserAtRest(held.terminal)) })));
    }

    /* A snapshot reached the disk, so what it holds never has to be repeated. */
    saved(offset: number): void {
        this.pty.saved(offset);
    }

    /* A screen that was taken but never reached the disk, so the next pass takes it again. */
    markChanged(): void {
        this.savedChanges = -1;
    }

    /* The screen and scrollback as text, for an agent that was linked to this session. */
    async plainText(): Promise<string> {
        await new Promise<void>((resolve) => this.whenParsed(resolve));
        return this.screen().plainText();
    }

    /*
     * Trades the cells of a terminal nobody looks at for the text that draws them again; true when it
     * did. Asked once per snapshot pass, and the passes are the only clock: no client, no output, no
     * resize and no reader since the previous one is a pass at rest.
     */
    packAtRest(): boolean {
        if (!(this.held instanceof LiveScreen) || this.unpackable === this.uses) {
            return false;
        }
        if (this.clients.size > 0 || this.restoring || this.uses !== this.seenUses) {
            this.seenUses = this.uses;
            this.restingPasses = 0;
            return false;
        }
        this.restingPasses += 1;
        if (this.restingPasses < (this.exited ? PACK_ENDED_PASSES : PACK_RUNNING_PASSES)) {
            return false;
        }
        const packed = this.held.pack();
        if (packed === null) {
            this.unpackable = this.uses;
            return false;
        }
        this.held.dispose();
        this.held = packed;
        return true;
    }

    /*
     * A screen for one client and the stream that continues it, as one step. From this call on the
     * client's output is held, and what it had buffered is dropped, since the screen holds it. The
     * screen is taken in the marker's callback, where every byte fed before the marker is parsed and
     * none after it, and `onScreen` runs there, before the held output flows.
     */
    snapshotFor(clientId: string, onScreen: (screen: string) => void): void {
        let stream = this.clients.get(clientId);
        if (!stream) {
            stream = { buffered: '', snapshot: null };
            this.clients.set(clientId, stream);
        }
        stream.buffered = '';
        const snapshot = stream.snapshot ?? { markers: 0, waiters: [] };
        stream.snapshot = snapshot;
        snapshot.markers += 1;
        snapshot.waiters.push(onScreen);
        const owner = stream;
        const asked = this.askScreen(SENT_SCROLLBACK_LINES);
        this.whenParsed(() => {
            snapshot.markers -= 1;
            if (snapshot.markers > 0) {
                asked.drop();
                return;
            }
            const screen = asked.take();
            owner.snapshot = null;
            this.screenTaken(clientId);
            for (const waiter of snapshot.waiters) {
                waiter(screen);
            }
            if (owner.buffered !== '' && this.clients.get(clientId) === owner) {
                // The attach reply resolves through promises before its output may resume.
                this.scheduleFlush(true);
            }
        });
    }

    attach(clientId: string, cols?: number, rows?: number): Promise<string> {
        if (cols !== undefined && rows !== undefined) {
            this.atWork(clientId, { cols, rows });
        }
        return new Promise((resolve) => this.snapshotFor(clientId, resolve));
    }

    detach(clientId: string): void {
        const stream = this.clients.get(clientId);
        if (!stream) {
            return;
        }
        this.clients.delete(clientId);
        this.releaseGrid(clientId);
        // Output held for a snapshot belongs after a screen this client is no longer streamed from.
        if (stream.snapshot === null && stream.buffered !== '') {
            this.deliver(clientId, stream.buffered);
        }
    }

    write(data: string): void {
        this.shellPrompt.input();
        this.pty.write(data);
    }

    /*
     * A line from Ruimte on a screen that is already running: a message another node left for this
     * one. Written to the emulator and to whoever is watching, never into the PTY, since the shell
     * must not read a byte nobody typed. It starts on a line of its own, because a prompt is
     * usually half drawn where this lands.
     */
    notice(text: string): void {
        this.append(`\r\n${dimmed(text)}`);
    }

    /*
     * What Terminal.app's Clear does: the buffer goes, the prompt line becomes the first, and the
     * shell is never told. Output waiting for its tick goes out first; every client then gets the
     * fresh screen through `resync`, and what arrives meanwhile is in that screen or follows it.
     */
    clear(resync: (clientId: string, screen: string) => void): Promise<void> {
        this.flush();
        return new Promise((resolve) => {
            this.whenParsed(() => {
                const { cwd, terminal } = this.screen();
                cwd.clear();
                terminal.clear();
                this.reshaped();
                const clientIds = this.attachedClients();
                let open = clientIds.length;
                if (open === 0) {
                    resolve();
                    return;
                }
                for (const clientId of clientIds) {
                    this.snapshotFor(clientId, (screen) => {
                        resync(clientId, screen);
                        open -= 1;
                        if (open === 0) {
                            resolve();
                        }
                    });
                }
            });
        });
    }

    /* A client's fit. A new grid is that client at work and sizes the PTY; a refit to the grid it had is not. */
    claim(clientId: string, cols: number, rows: number): void {
        const previous = this.claims.get(clientId);
        if (previous?.cols === cols && previous.rows === rows) {
            return;
        }
        this.atWork(clientId, { cols, rows });
    }

    /* A keystroke hands the PTY to the client it came from, at the grid that client fits; a follower claims none. */
    activate(clientId: string): void {
        const claim = this.claims.get(clientId);
        if (claim) {
            this.atWork(clientId, claim);
        }
    }

    /* The claims stay in the order their clients were last at work. */
    private atWork(clientId: string, claim: { cols: number; rows: number }): void {
        this.claims.delete(clientId);
        this.claims.set(clientId, claim);
        this.resize(claim.cols, claim.rows);
    }

    /* A grid held for a client that left goes to the one last at work among those that stay, unless one of them fits it. */
    private releaseGrid(clientId: string): void {
        const left = this.claims.get(clientId);
        this.claims.delete(clientId);
        if (left?.cols !== this.cols || left.rows !== this.rows) {
            return;
        }
        const staying = [...this.claims].filter(([id]) => this.clients.has(id)).map(([, claim]) => claim);
        const next = staying.at(-1);
        if (next !== undefined && !staying.some((claim) => claim.cols === this.cols && claim.rows === this.rows)) {
            this.resize(next.cols, next.rows);
        }
    }

    resize(cols: number, rows: number): void {
        if (cols === this.cols && rows === this.rows) {
            return;
        }
        this.cols = cols;
        this.rows = rows;
        this.reshaped();
        if (!this.restoring) {
            this.screen().terminal.resize(cols, rows);
        }
        if (!this.exited) {
            this.pty.resize(cols, rows);
        }
    }

    signal(signal: 'SIGINT' | 'SIGTERM' | 'SIGKILL'): void {
        if (!this.exited) {
            this.pty.kill(signal);
        }
    }

    kill(): void {
        this.flush();
        if (this.exited) {
            return;
        }
        this.pty.kill('SIGHUP');
        if (this.killTimer === null) {
            this.killTimer = setTimeout(() => {
                this.killTimer = null;
                if (!this.exited) {
                    this.pty.kill('SIGKILL');
                }
            }, KILL_ESCALATION_MS);
        }
    }

    killSettled(): Promise<void> {
        return this.pty.killSettled();
    }

    dispose(): void {
        this.shellPrompt.dispose();
        this.clearTimers();
        this.clients.clear();
        for (const run of [...this.parsedWaiters]) {
            run();
        }
        if (this.held instanceof LiveScreen) {
            this.held.dispose();
        }
    }

    private clearTimers(): void {
        if (this.flushTimer !== null) {
            clearTimeout(this.flushTimer);
            this.flushTimer = null;
        }
        if (this.killTimer !== null) {
            clearTimeout(this.killTimer);
            this.killTimer = null;
        }
    }

    flush(): void {
        if (this.flushTimer !== null) {
            clearTimeout(this.flushTimer);
            this.flushTimer = null;
        }
        let delivered = false;
        for (const [clientId, stream] of this.clients) {
            if (stream.snapshot !== null || stream.buffered === '') {
                continue;
            }
            const data = stream.buffered;
            stream.buffered = '';
            this.deliver(clientId, data);
            delivered = true;
        }
        if (delivered) {
            this.lastOutputAt = Date.now();
        }
    }

    /* The cells, built again when they were packed. Text and cells hold the same bytes, so this changes nothing a client sees. */
    private screen(): LiveScreen {
        this.uses += 1;
        if (!(this.held instanceof LiveScreen)) {
            this.held = LiveScreen.unpack(this.held);
        }
        return this.held;
    }

    /*
     * A screen to take once a marker written now is parsed. Two markers with no write between them see
     * the same bytes, so the later one gets the screen the first one serialized, whichever client asked.
     */
    private askScreen(scrollback: number): AskedScreen {
        const changes = this.changes;
        this.screensAsked += 1;
        const drop = (): void => {
            this.screensAsked -= 1;
            if (this.screensAsked === 0) {
                this.lastScreen = null;
            }
        };
        return {
            take: () => {
                if (this.lastScreen?.changes !== changes || this.lastScreen.scrollback !== scrollback) {
                    this.lastScreen = { changes, scrollback, screen: this.screen().serialize(scrollback) };
                }
                const screen = this.lastScreen.screen;
                drop();
                return screen;
            },
            drop
        };
    }

    // A resize or a clear changes the screen at once, not in parsing order, so no screen from before it may be handed out again.
    private reshaped(): void {
        this.changes += 1;
        this.lastScreen = null;
    }

    // xterm calls back in the middle of its write loop: every earlier write is parsed there, no later one is.
    private whenParsed(callback: () => void): void {
        const run = (): void => {
            if (this.parsedWaiters.delete(run)) {
                callback();
            }
        };
        this.parsedWaiters.add(run);
        this.screen().terminal.write('', run);
    }

    private scheduleFlush(defer = false): void {
        if (this.flushTimer === null) {
            const elapsed = this.lastOutputAt === null ? OUTPUT_TICK_MS : Math.max(0, Date.now() - this.lastOutputAt);
            const delay = Math.max(0, OUTPUT_TICK_MS - elapsed);
            if (delay === 0 && !defer) {
                this.flush();
            } else {
                this.flushTimer = setTimeout(() => this.flush(), delay);
            }
        }
    }

    private append(text: string): void {
        this.changes += 1;
        this.screen().terminal.write(text);
        for (const stream of this.clients.values()) {
            stream.buffered += text;
        }
        if (this.clients.size > 0) {
            this.scheduleFlush();
        }
    }

    private receive(bytes: Uint8Array): void {
        this.parsed.feed(bytes);
        const text = this.decoder.decode(bytes, { stream: true });
        if (text !== '') {
            this.append(text);
        }
        const { total } = this.parsed;
        if (total - this.reportedAt >= READ_REPORT_BYTES) {
            this.reportedAt = total;
            this.whenParsed(() => this.pty.read(total));
        }
    }

    private handleExit(exitCode: number): void {
        if (this.exited) {
            return;
        }
        this.exitCode = exitCode;
        this.shellPrompt.dispose();
        this.changes += 1;
        this.clearTimers();
        this.flush();
        this.onExit(exitCode);
    }
}
