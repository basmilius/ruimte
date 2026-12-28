import { onTestFinished } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeLiveStreamFrame, type AgentStatus, type ComputerUseStatus, type LiveStreamFrame } from '@ruimte/contracts';
import type { Timers } from '../timers.ts';
import type { SessionEvent } from '../wire.ts';
import { ComputerUse, type ComputerUseOptions } from './computer-use.ts';
import { FILM_MAGIC } from './film-protocol.ts';
import type { FilmView, HelperRequest, HelperSession, HelperSessions, RunningApp, SequenceStepResult, StateResult, ViewResult } from './helper-protocol.ts';
import { ComputerHelper, HelperUnreachable, type HelperReader, type HelperTransport } from './helper.ts';
import { ComputerUseStore } from './store.ts';
import type { ProcessRow } from './terminal-apps.ts';

/* Timers that only move when a test says so, with the clock the approvals read beside them. */
export class ManualTimers implements Timers {
    now = 1_000;
    private entries: { at: number; ms: number; run: () => void }[] = [];

    set(run: () => void, ms: number): () => void {
        const entry = { at: this.now + ms, ms, run };
        this.entries.push(entry);
        return () => {
            this.entries = this.entries.filter((candidate) => candidate !== entry);
        };
    }

    get waiting(): number {
        return this.entries.length;
    }

    /* The timers set for this long, apart from the others that run meanwhile. */
    waitingFor(ms: number): number {
        return this.entries.filter((entry) => entry.ms === ms).length;
    }

    advance(ms: number): void {
        this.now += ms;
        const due = this.entries.filter((entry) => entry.at <= this.now).sort((a, b) => a.at - b.at);
        this.entries = this.entries.filter((entry) => entry.at > this.now);
        for (const entry of due) {
            entry.run();
        }
    }
}

export const TEXT_EDIT = { name: 'TextEdit', pid: 501, bundleId: 'com.example.textedit', frontmost: true } satisfies RunningApp;
export const SHELL_APP: RunningApp = { name: 'Shells', pid: 777, bundleId: 'com.example.shells' };

export const SAMPLE_WINDOW = '[0] Window:StandardWindow "Untitled" (292,161 586x488)';

export const SAMPLE_STATE = {
    app: { name: 'TextEdit', pid: 501, bundleId: 'com.example.textedit' },
    window: { title: 'Untitled', frame: { x: 292, y: 161, width: 586, height: 488 } },
    screenshot: { path: '/home/computer-use/screenshots/shot.png', width: 1172, height: 976, scale: 2, origin: { x: 292, y: 161 } },
    elements: 2,
    tree: [SAMPLE_WINDOW, '  [1] TextArea value="hi" (292,261 586x382) focused']
};

const HELD_REFUSALS = {
    paused: { ok: false, error: 'the person paused the session; wait until they resume', code: 'paused' },
    takenOver: { ok: false, error: 'the person took over; wait until they resume', code: 'taken-over' }
} as const;

const STOPPED_REFUSAL = { ok: false, error: 'stopped by the person (⌥⎋ or the stop button). Run `cu state <app>` to continue.', code: 'stopped' };

const NO_SESSION: HelperSession = { active: false, mode: 'running', stopped: false };

/* The agent whose session a test means when it names none. */
const FIRST_AGENT = 'chat-1';

/* A film the helper runs: `view` and `frame` write what the real one writes. */
class FakeFilm {
    readonly request: HelperRequest;
    close: () => void = () => undefined;
    private readonly reader: HelperReader;

    constructor(request: HelperRequest, reader: HelperReader) {
        this.request = request;
        this.reader = reader;
    }

    view(view: FilmView): void {
        this.reader.data(filmMessage(1, new TextEncoder().encode(JSON.stringify(view))));
    }

    frame(frame: LiveStreamFrame): void {
        this.reader.data(filmMessage(2, encodeLiveStreamFrame(frame)));
    }
}

export function filmMessage(kind: number, payload: Uint8Array): Uint8Array {
    const message = new Uint8Array(5 + payload.byteLength);
    message[0] = kind;
    new DataView(message.buffer).setUint32(1, payload.byteLength);
    message.set(payload, 5);

    return message;
}

/* The helper app as a socket that answers from a script, a session per agent kept the way the helper keeps them; it records every request it got. */
export class FakeHelper implements HelperTransport {
    running = true;
    readonly requests: HelperRequest[] = [];
    apps: RunningApp[] = [TEXT_EDIT, SHELL_APP];
    accessibility = true;
    screenRecording = true;
    sequence = false;
    instance?: string;
    desktop?: { token: string; unavailable: boolean };
    // Whether the Mac can have a screen for agents; absent for a helper from before it.
    agentScreen?: { available: boolean; problem?: string };
    sequenceStep: ((request: HelperRequest) => Promise<SequenceStepResult>) | null = null;
    // The grants macOS already showed its dialog for, which it shows once per app.
    readonly askedBefore = new Set<string>();
    error: string | null = null;
    // The code the helper puts beside `error`, such as needs-front for a call only the front can do.
    errorCode: string | null = null;
    readonly sessions = new Map<string, HelperSession>();
    // How often the person stopped every agent at once.
    stops = 0;
    // A helper of a Ruimte from before sessions per agent, until it is quit.
    outdated = false;
    // Runs as an app command arrives, before the helper looks at its session: the person's hand in between.
    onAct: (() => void) | null = null;
    // An app that does not run until `open` names its bundle id, which then answers with it.
    launchable: RunningApp | null = null;
    // How many requests a helper told to quit still answers, the way the real one does for a moment.
    lingerAfterQuit = 0;
    // What a state answers, and a state after an action or a wait: change it to have the window change.
    state: StateResult = SAMPLE_STATE;
    // The value `read` answers for an element.
    readValue = 'hi';
    // Whether a `wait` saw its condition hold before its timeout.
    waitMet = true;
    // What `view` answers.
    view: ViewResult = { state: 'none' };
    // What it answers a film with instead of filming.
    filmRefusal: unknown = null;
    // The films that run, the oldest first.
    films: FakeFilm[] = [];
    private lingering: number | null = null;

    async stream(request: HelperRequest, reader: HelperReader): Promise<() => void> {
        if (!this.running) {
            throw new HelperUnreachable('connect ENOENT');
        }

        this.requests.push(request);

        if (this.filmRefusal !== null) {
            reader.data(new TextEncoder().encode(JSON.stringify(this.filmRefusal)));
            reader.closed();

            return () => undefined;
        }

        const film = new FakeFilm(request, reader);

        const close = (): void => {
            if (this.films.includes(film)) {
                this.films = this.films.filter((other) => other !== film);
                reader.closed();
            }
        };

        film.close = close;
        this.films.push(film);
        reader.data(FILM_MAGIC);

        return close;
    }

    async send(request: HelperRequest): Promise<unknown> {
        if (this.lingering !== null) {
            if (this.lingering === 0) {
                this.running = false;
                this.lingering = null;
            } else {
                this.lingering -= 1;
            }
        }
        if (!this.running) {
            throw new HelperUnreachable('connect ENOENT');
        }
        this.requests.push(request);
        if (request.command === 'quit') {
            this.outdated = false;
            if (this.lingerAfterQuit === 0) {
                this.running = false;
            } else {
                this.lingering = this.lingerAfterQuit;
            }
            // A fresh launch reads the grants anew; this one keeps what it had.
            return { ok: true, result: { stopped: true } };
        }
        if (request.command === 'pause' || request.command === 'resume' || request.command === 'stop' || request.command === 'take-over') {
            const { command, agent } = request;
            if (command === 'stop' && agent === undefined) {
                this.stops++;
            }
            for (const id of agent === undefined ? [...this.sessions.keys()] : [agent]) {
                this.press(command, id);
            }
            return { ok: true, result: this.report };
        }
        if (request.command === 'clear-stop') {
            const { agent = FIRST_AGENT } = request;
            this.sessions.set(agent, { ...this.sessionOf(agent), stopped: false });
            return { ok: true, result: this.report };
        }
        if (request.command === 'doctor') {
            const grant = request.grant;
            const granted = grant === 'accessibility' ? this.accessibility : this.screenRecording;
            const asks = request.prompt === true && grant !== undefined && !granted && !this.askedBefore.has(grant);
            if (asks) {
                this.askedBefore.add(grant);
            }
            return {
                ok: true,
                result: {
                    accessibility: { granted: this.accessibility },
                    screenRecording: { granted: this.screenRecording },
                    ready: this.accessibility && this.screenRecording,
                    ...(this.sequence ? { sequence: true } : {}),
                    ...(this.desktop ? { desktop: this.desktop } : {}),
                    ...(this.agentScreen ? { agentScreen: this.agentScreen } : {}),
                    ...(this.outdated ? { session: NO_SESSION } : this.report),
                    ...(asks ? { asked: [grant] } : {})
                }
            };
        }
        if (request.command === 'apps') {
            return { ok: true, result: { apps: this.apps } };
        }
        if (request.command === 'presence') {
            return this.presence(request);
        }
        if (request.command === 'to-agent-screen' || request.command === 'close-agent-screen') {
            return { ok: true, result: this.report };
        }
        if (request.command === 'view') {
            return { ok: true, result: this.view };
        }
        this.onAct?.();
        const { agent = FIRST_AGENT } = request;
        const session = this.sessionOf(agent);
        if (session.stopped && request.command !== 'state') {
            return STOPPED_REFUSAL;
        }
        if (session.active && session.mode !== 'running') {
            return HELD_REFUSALS[session.mode];
        }
        this.sessions.set(agent, { ...session, active: true, stopped: false });
        if (this.error !== null) {
            return { ok: false, error: this.error, ...(this.errorCode === null ? {} : { code: this.errorCode }) };
        }
        if (request.command === 'state') {
            return { ok: true, result: this.state };
        }

        if (request.command === 'sequence-step' && this.sequence && this.sequenceStep) {
            return { ok: true, result: await this.sequenceStep(request) };
        }

        if (request.command === 'sequence-state' && this.sequence) {
            const { sequenceToken: _token, sequenceElements: _elements, ...state } = this.state;

            return { ok: true, result: { ...state, screenshot: {} } };
        }

        if (request.command === 'read') {
            return {
                ok: true,
                result: { app: SAMPLE_STATE.app, element: request.element, role: 'TextArea', value: this.readValue, frame: { x: 1, y: 2, width: 3, height: 4 } }
            };
        }
        if (request.command === 'wait') {
            const condition =
                request.text !== undefined
                    ? `"${request.text}" to appear`
                    : request.gone !== undefined
                      ? `"${request.gone}" to go`
                      : `element ${request.element} to have the value "${request.value}"`;
            return {
                ok: true,
                result: { app: SAMPLE_STATE.app, met: this.waitMet, condition, waited: this.waitMet ? 1.5 : (request.timeout ?? 0), state: this.state }
            };
        }
        const launched = request.command === 'open' && this.launchable?.bundleId === request.app ? this.launchable : null;
        if (launched !== null) {
            this.apps = [...this.apps, launched];
        }
        return {
            ok: true,
            result: {
                app: launched === null ? SAMPLE_STATE.app : { name: launched.name, pid: launched.pid, bundleId: launched.bundleId },
                method: 'AXPress',
                target: { role: 'Button', label: 'Save', window: 'Untitled' },
                point: { x: 400, y: 300 },
                ...(request.withState ? { settled: true, state: this.state } : {})
            }
        };
    }

    /* The requests that acted on an app, leaving out the doctor and apps calls every action makes first. */
    get acted(): HelperRequest[] {
        return this.requests.filter((request) => !['doctor', 'apps', 'quit', 'presence', 'pause', 'resume', 'stop', 'clear-stop'].includes(request.command));
    }

    /* What the daemon had the helper show, as `state` or `state: step`. */
    get presences(): string[] {
        return this.requests
            .filter((request) => request.command === 'presence')
            .map((request) => (request.step === undefined ? `${request.state}` : `${request.state}: ${request.step}`));
    }

    get session(): HelperSession {
        return this.sessionOf(FIRST_AGENT);
    }

    sessionOf(agent: string): HelperSession {
        return this.sessions.get(agent) ?? NO_SESSION;
    }

    private get report(): HelperSessions {
        return {
            sessions: [...this.sessions].map(([agent, session]) => ({ agent, ...session })),
            stops: this.stops,
            ...(this.instance ? { instance: this.instance } : {})
        };
    }

    /* The person's own hand: pausing, taking over or stopping one agent from the menu or by a click. */
    hold(mode: 'paused' | 'takenOver' | 'running', agent = FIRST_AGENT): void {
        this.sessions.set(agent, { ...this.sessionOf(agent), active: true, mode });
    }

    stop(agent = FIRST_AGENT): void {
        this.sessions.set(agent, { active: false, mode: 'running', stopped: true });
    }

    /* The key that stops every agent. */
    stopAll(): void {
        this.stops++;
        for (const [agent, session] of this.sessions) {
            if (session.active) {
                this.stop(agent);
            }
        }
    }

    /* What the items of the menu bar item do: nothing without a session, and a pause while paused is no resume. */
    private press(action: 'pause' | 'resume' | 'stop' | 'take-over', agent: string): void {
        const { active, mode } = this.sessionOf(agent);
        if (!active) {
            return;
        }
        if (action === 'stop') {
            this.stop(agent);
        } else if (action === 'pause' && mode === 'running') {
            this.hold('paused', agent);
        } else if (action === 'take-over') {
            this.hold('takenOver', agent);
        } else if (action === 'resume' && mode !== 'running') {
            this.hold('running', agent);
        }
    }

    private presence(request: HelperRequest): unknown {
        const { agent = FIRST_AGENT } = request;
        const session = this.sessionOf(agent);
        const settles = request.state === 'done' || request.state === 'end' || request.ends === true;
        if (session.stopped && !settles) {
            return STOPPED_REFUSAL;
        }
        if (!session.active && settles) {
            return { ok: true, result: { session: false, shown: null } };
        }
        if (request.state === 'end') {
            this.sessions.set(agent, NO_SESSION);
            return { ok: true, result: { session: false, shown: null } };
        }
        const { mode } = session;
        // The real helper ends the session once `done`, or a state that ends, has faded.
        this.sessions.set(agent, settles ? NO_SESSION : { ...session, active: true });
        return { ok: true, result: { session: true, shown: mode === 'running' ? request.state : mode === 'paused' ? 'paused' : 'takeover', mode } };
    }
}

/* A shell under the app with pid 777, on a pty of its own: what a terminal looks like in the process table. */
const PROCESSES: ProcessRow[] = [
    { pid: 501, ppid: 1, tty: null },
    { pid: 777, ppid: 1, tty: null },
    { pid: 778, ppid: 777, tty: 'ttys004' }
];

export interface ComputerSetup {
    home: string;
    helper: FakeHelper;
    timers: ManualTimers;
    computer: ComputerUse;
    /* The status a client last heard. */
    status: () => ComputerUseStatus;
    runs: Map<string, string>;
    launches: string[];
}

export async function tempHome(): Promise<string> {
    const home = await mkdtemp(join(tmpdir(), 'ruimte-computer-'));
    // Several test files share this module, so register cleanup with the test that asked for the home.
    onTestFinished(() => rm(home, { recursive: true, force: true }));
    await writeFile(join(home, 'local.key'), 'secret\n');
    return home;
}

/* A computer use service over a fake helper, a fixed process table and manual timers; `enabled` turns it on first. */
export async function computerSetup(
    options: { home?: string; enabled?: boolean; helper?: FakeHelper; overrides?: Partial<ComputerUseOptions> } = {}
): Promise<ComputerSetup> {
    const home = options.home ?? (await tempHome());
    const helper = options.helper ?? new FakeHelper();
    const timers = new ManualTimers();
    const runs = new Map<string, string>([
        ['chat-1', 'chat:a'],
        ['term-1', 'terminal:b']
    ]);
    const launches: string[] = [];
    const store = new ComputerUseStore(home, () => timers.now);
    await store.load();
    const computer = new ComputerUse({
        home,
        store,
        helper: new ComputerHelper({
            home,
            appPath: '/Applications/Ruimte Computer Use.app',
            transport: helper,
            launch: async (appPath) => {
                launches.push(appPath);
                helper.running = true;
            },
            // Read from memory, so the path of a call holds no file I/O and `until` needs no clock.
            secret: async () => 'secret',
            sleep: async () => undefined
        }),
        runOf: (id) => runs.get(id) ?? null,
        describe: async (id) => ({
            surface: id.startsWith('term') ? 'terminal' : 'chat',
            nodeTitle: `Node ${id}`,
            projectId: 'p1',
            projectName: 'Ruimte',
            color: '#155dfc'
        }),
        processes: async () => PROCESSES,
        findApp: async (name) => (name === 'Notes' ? { name: 'Notes', bundleId: 'com.example.notes' } : null),
        now: () => timers.now,
        timers,
        ...options.overrides
    });
    const statuses: ComputerUseStatus[] = [];
    computer.subscribe('status-watch', (event) => {
        if (event.event === 'computer.status') {
            statuses.push(event.payload);
        }
    });

    const status = (): ComputerUseStatus => {
        const last = statuses.at(-1);
        if (last === undefined) {
            throw new Error('no client heard a status yet');
        }
        return last;
    };

    if (options.enabled !== false) {
        await computer.setEnabled(true, 'en');
    }
    return { home, helper, timers, computer, status, runs, launches };
}

/* Lets the promise chains of the service run without a clock: every turn of the event loop, until the condition holds. */
export async function until(condition: () => boolean): Promise<void> {
    for (let i = 0; i < 1000 && !condition(); i++) {
        await new Promise<void>((resolve) => setImmediate(resolve));
    }
    if (!condition()) {
        throw new Error('the condition never held');
    }
}

export function chatInfo(chatId: string, status: AgentStatus): SessionEvent {
    return { event: 'chat.event', payload: { chatId, event: { type: 'info', info: { chatId, status } } } } as unknown as SessionEvent;
}

export function terminalStatus(sessionId: string, status: AgentStatus): SessionEvent {
    return { event: 'session.status', payload: { sessionId, agent: { status } } } as unknown as SessionEvent;
}
