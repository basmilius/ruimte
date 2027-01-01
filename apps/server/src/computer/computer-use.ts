import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { CodedError } from '@adecore/agents';
import {
    RUIMTE_BUNDLE_IDS,
    type ComputerAppGrants,
    type ComputerApproval,
    type ComputerApprovalChoice,
    type ComputerControlAction,
    type ComputerFrame,
    type ComputerFramePayload,
    type ComputerGrant,
    type ComputerRequestGrantResult,
    type ComputerRevokeKind,
    type ComputerUseStatus,
    type ComputerWatchPayload
} from '@ruimte/contracts';
import { ClientSinks } from '../client-sinks.ts';
import { errorText } from '../error-text.ts';
import { mapLimited } from '../map-limited.ts';
import type { NodeLifecycle } from '../node-lifecycle.ts';
import { PERSON_HOLD_CODES, personHoldOfCode, type PersonHoldCode } from '../person-hold.ts';
import { realTimers, type Timers } from '../timers.ts';
import type { SessionEvent, SessionSink } from '../wire.ts';
import { AgentSession } from './agent-session.ts';
import { APPROVAL_WAIT_MS, CALL_BUDGET_MS, ComputerApprovals, inTurn, MAX_HOLD_MS, type AppRef, type CallerInfo } from './approvals.ts';
import { ComputerFilms } from './films.ts';
import {
    ActionResultSchema,
    AppsResultSchema,
    DoctorResultSchema,
    ClosedScreenSchema,
    IconResultSchema,
    PresenceResultSchema,
    PressResultSchema,
    ReadResultSchema,
    StateResultSchema,
    ViewResultSchema,
    WaitResultSchema,
    type ActionResult,
    type AppCommand,
    type DoctorResult,
    type HelperRequest,
    type HelperSession,
    type HelperSessions,
    type ReadResult,
    type RunningApp,
    type StateResult,
    type ViewResult,
    type WaitResult
} from './helper-protocol.ts';
import { answerWithinMs, HelperFailure, helperDirectory, type ComputerHelper } from './helper.ts';
import { AppLanes, type LineOutcome } from './lanes.ts';
import { overlayWords, presenceWords } from './overlay-words.ts';
import { SessionPresence, type PresenceShow } from './presence.ts';
import { checkedSteps, runSequence, sequenceReference, type ComputerTurn, type SequenceReference, type SequenceResult, type SequenceStep } from './sequence.ts';
import { writeHelperFile, type ComputerUseStore } from './store.ts';
import { isKnownTerminal, readProcessTable, runsShells, type ProcessRow, type ProcessTable } from './terminal-apps.ts';
import { diffTree, rememberTree, type TreeView } from './tree-diff.ts';

/* A no to an agent: the code a script branches on, the sentence the model reads, what it may pick instead. */
class ComputerRefusal extends CodedError {}

/* How often a call held by the person's pause asks the helper whether they resumed. */
const HOLD_POLL_MS = 500;

/* How often the machine asks how a running session stands, so a pause, a stop or the helper's own end shows without a call. */
export const SESSION_POLL_MS = 2_000;

/*
 * The person holds the Mac. Nothing the agent does changes that, so the words steer it away from trying. A take-over
 * also follows when macOS refused to bring the person's app back, and the helper names no such cause in its code.
 */
const HELD_WORDS: Record<PersonHoldCode, string> = {
    paused: 'The person paused the session. Call computer_state again with wait 40, which holds until they resume, and act only after it: they may have changed the window. Do not try to reach the app another way meanwhile',
    'taken-over':
        'The person took over the Mac, or macOS kept the app you operate in front of theirs and did not bring theirs back. It comes back to you a few seconds after they let go: call computer_state again with wait 40, which holds until then, and go on from that state, since they may have changed the window. Do not try to reach the app another way meanwhile'
};

const STOPPED_WORDS = 'The person stopped you; ask them before you operate an app again, and once they agree start with computer_state';

/* One agent acts in an app at a time; the words name the one that does, by the title the person sees. */
function busyRefusal(app: string, nodeTitle: string | null): ComputerRefusal {
    return new ComputerRefusal(
        'busy',
        `Another agent acts in ${app} now${nodeTitle === null ? '' : `, from "${nodeTitle}"`}; call again with wait 40, which holds until it is free, or go on with another app or work that needs none`
    );
}

function outdatedRefusal(app: string): ComputerRefusal {
    return new ComputerRefusal('stale-state', `Another agent acted in ${app} since you read it. Read a fresh computer_state before you act there`);
}

function sequenceRunsRefusal(): ComputerRefusal {
    return new ComputerRefusal('busy', 'A sequence is still running. Wait for its result before operating an app');
}

function notInSessionRefusal(): ComputerRefusal {
    return new ComputerRefusal('not-in-session', 'Only an agent in a chat or a terminal that runs now operates an app');
}

/* The status of a helper that answered `doctor`. */
function runningStatus(doctor: DoctorResult): ComputerUseStatus {
    return { enabled: true, present: true, running: true, accessibility: doctor.accessibility.granted, screenRecording: doctor.screenRecording.granted };
}

/* The helper's command for each press of a person. */
const PRESSES = {
    pause: 'pause',
    resume: 'resume',
    stop: 'stop',
    takeOver: 'take-over',
    toAgentScreen: 'to-agent-screen'
} as const satisfies Record<ComputerControlAction, HelperRequest['command']>;

const DOCTOR: HelperRequest = { command: 'doctor', prompt: false };

const NO_FRAME: ComputerFrame = { locked: false, picture: null };

function frameOf(view: ViewResult | null): ComputerFrame {
    if (view === null || view.state !== 'live') {
        return { locked: view?.state === 'locked', picture: null };
    }

    const { state: _state, image, title, cursor, ...picture } = view;

    return { locked: false, picture: { ...picture, image: image ?? null, title: title ?? null, cursor: cursor ?? null } };
}

/* What reads an app and changes nothing in it, so it neither waits for an agent that acts there nor keeps one out. */
const READING: ReadonlySet<AppCommand> = new Set(['state', 'read', 'wait']);

function offRefusal(): ComputerRefusal {
    return new ComputerRefusal('computer-use-off', 'Computer use is off on this machine; only a person turns it on, in Ruimte');
}

function desktopRefusal(unavailable: boolean): ComputerRefusal {
    if (unavailable) {
        return new ComputerRefusal(
            'desktop-unavailable',
            'The Mac is locked or its desktop is inactive. Wait for the person to return, then read a fresh computer_state. Do not retry an interrupted action.'
        );
    }

    return new ComputerRefusal(
        'desktop-changed',
        'The Mac session or helper changed. Read a fresh computer_state and check the result of any interrupted action before continuing.'
    );
}

function declinedRefusal(name: string): ComputerRefusal {
    return new ComputerRefusal('declined', `The person did not let you operate ${name}; leave it alone unless they ask you to`);
}

function terminalRefusal(name: string): ComputerRefusal {
    return new ComputerRefusal(
        'terminal',
        `${name} runs shells, and an agent never operates a terminal, not even with a person's yes; run commands in your own shell instead`
    );
}

/* Where the helper looks for an app by name; the same folders, so a name the daemon finds is the app the helper opens. */
function applicationFolders(): string[] {
    return ['/Applications', '/Applications/Utilities', '/System/Applications', '/System/Applications/Utilities', join(homedir(), 'Applications')];
}

async function plistValue(plist: string, key: string): Promise<string | null> {
    const child = Bun.spawn(['plutil', '-extract', key, 'raw', '-o', '-', plist], { stdout: 'pipe', stderr: 'ignore' });
    const text = (await new Response(child.stdout).text()).trim();
    return (await child.exited) === 0 && text !== '' ? text : null;
}

function fileNameOf(bundle: string): string {
    return basename(bundle).replace(/\.app$/i, '');
}

interface InstalledAppSources {
    folders?: string[];
    read?: (plist: string, key: string) => Promise<string | null>;
}

// Each read is a `plutil` process, and a Mac has hundreds of apps; all at once would start them all together.
const PLIST_READS_AT_ONCE = 8;

/*
 * An app that does not run yet, for `open`: by the file name of its bundle, or else by the name it
 * shows (`CFBundleDisplayName`), which differs for some apps. Only the second reads every bundle.
 */
export async function findInstalledApp(name: string, sources: InstalledAppSources = {}): Promise<AppRef | null> {
    const read = sources.read ?? plistValue;
    const wanted = name
        .trim()
        .toLowerCase()
        .replace(/\.app$/, '');
    const listed = await Promise.all(
        (sources.folders ?? applicationFolders()).map(async (folder) =>
            (await readdir(folder).catch(() => [] as string[])).filter((entry) => entry.toLowerCase().endsWith('.app')).map((entry) => join(folder, entry))
        )
    );
    const bundles = listed.flat();
    const infoOf = (bundle: string): string => join(bundle, 'Contents', 'Info.plist');
    let matches = bundles.filter((bundle) => fileNameOf(bundle).toLowerCase() === wanted);
    if (matches.length === 0) {
        const shown = await mapLimited(bundles, PLIST_READS_AT_ONCE, (bundle) => read(infoOf(bundle), 'CFBundleDisplayName'));
        matches = bundles.filter((_bundle, i) => shown[i]?.toLowerCase() === wanted);
    }
    for (const bundle of matches) {
        const bundleId = await read(infoOf(bundle), 'CFBundleIdentifier');
        if (bundleId !== null) {
            return { name: fileNameOf(bundle), bundleId };
        }
    }
    return null;
}

type AppAccess = 'always' | 'this-time' | 'ask' | 'terminal' | 'no-bundle-id';

interface ListedApp {
    app: RunningApp;
    access: AppAccess;
}

interface AppsOutcome {
    apps: ListedApp[];
    doctor: DoctorResult;
}

type Resolved = { kind: 'running'; app: RunningApp } | { kind: 'ambiguous'; matches: RunningApp[] } | { kind: 'none' };

/*
 * The app a query names, the way the helper reads one: a pid, a bundle id, or a name with or without
 * `.app`. The name is the one it shows, which macOS localizes, or the file name of its bundle, which it does not.
 */
export function resolveApp(query: string, apps: readonly RunningApp[]): Resolved {
    const wanted = query.trim().toLowerCase();
    if (/^\d+$/.test(wanted)) {
        const byPid = apps.find((app) => app.pid === Number(wanted));
        return byPid ? { kind: 'running', app: byPid } : { kind: 'none' };
    }
    const byBundle = apps.find((app) => app.bundleId?.toLowerCase() === wanted);
    if (byBundle) {
        return { kind: 'running', app: byBundle };
    }
    const bare = wanted.replace(/\.app$/, '');
    const byName = apps.filter((app) => app.name.toLowerCase() === bare || app.bundleName?.toLowerCase() === bare);
    if (byName.length > 1) {
        return { kind: 'ambiguous', matches: byName };
    }
    return byName.length === 1 ? { kind: 'running', app: byName[0]! } : { kind: 'none' };
}

function appLine(app: RunningApp): string {
    return `app\t${app.name}\t${app.bundleId ?? '-'}\t${app.pid}`;
}

const APPS_SEE = 'see\tcomputer_apps\tevery app that runs, with its bundle id and pid';

// The actions `computer_act` bundles; every other `cu` command is a tool of its own.
export const COMPUTER_ACTS = ['click', 'type', 'key', 'set-value', 'scroll', 'drag'] as const;

function computerTool(command: string): string {
    return COMPUTER_ACTS.some((act) => act === command) ? 'computer_act' : `computer_${command.replaceAll('-', '_')}`;
}

/*
 * The helper words its errors and notes for `cu`, its own command line; an agent calls the tools instead, and a
 * missing grant is a person's to give.
 */
export function agentWords(message: string): string {
    return message
        .replace(
            /(r)un `cu doctor`(?: and follow its steps)?/gi,
            (_, first: string) => `${first === 'R' ? 'A' : 'a'} person grants it to Ruimte Computer Use in System Settings`
        )
        .replace(/`cu ([a-z-]+)/g, (_, action: string) => `\`${computerTool(action)}`);
}

export interface ComputerUseOptions {
    home: string;
    store: ComputerUseStore;
    helper: ComputerHelper;
    /* The run a chat or terminal is on now, or null when none runs under that id. */
    runOf: (callerId: string) => string | null;
    describe: (callerId: string) => Promise<CallerInfo>;
    processes?: ProcessTable;
    findApp?: (name: string) => Promise<AppRef | null>;
    now?: () => number;
    timers?: Timers;
}

type HelperAnswer = StateResult | ReadResult | WaitResult | ActionResult;

const ANSWER_SCHEMAS: Record<Exclude<AppCommand, 'state'>, typeof ReadResultSchema | typeof WaitResultSchema | typeof ActionResultSchema> = {
    read: ReadResultSchema,
    wait: WaitResultSchema,
    click: ActionResultSchema,
    scroll: ActionResultSchema,
    type: ActionResultSchema,
    key: ActionResultSchema,
    'set-value': ActionResultSchema,
    open: ActionResultSchema,
    menu: ActionResultSchema,
    drag: ActionResultSchema
};

/* The fields of a helper request an agent's call fills, besides the command and the app. */
export type OperateInput = Omit<
    HelperRequest,
    | 'command'
    | 'app'
    | 'agent'
    | 'name'
    | 'color'
    | 'secret'
    | 'sessionID'
    | 'desktopToken'
    | 'sequenceToken'
    | 'deadlineMs'
    | 'prompt'
    | 'state'
    | 'step'
    | 'ends'
>;

/* What a call keeps of its budget for the state `wait` answers with once it stops reading. */
const WAIT_STATE_MS = 5_000;

/* How many seconds `wait` may read within what is left of its call's budget; the agent calls again for the rest. */
function waitSliceS(askedS: number, startedMs: number, nowMs: number): number {
    const leftS = Math.floor((startedMs + CALL_BUDGET_MS - WAIT_STATE_MS - nowMs) / 1000);

    return Math.max(1, Math.min(askedS, leftS));
}

/*
 * Computer use on this machine: the setting, the helper app, and the rules an agent's call passes
 * before the helper acts. Off, nothing starts the helper. On, every call that reads or operates an
 * app needs a person's yes for that app, in every permission mode, and a terminal is never one. Agents
 * work side by side, each in a session of its own (`AgentSession`) and one at a time per app (`AppLanes`).
 */
export class ComputerUse {
    readonly approvals: ComputerApprovals;
    /* The windows of agents being filmed, for whoever follows them. */
    readonly films: ComputerFilms;
    private readonly home: string;
    private readonly store: ComputerUseStore;
    private readonly helper: ComputerHelper;
    private readonly runOf: (callerId: string) => string | null;
    private readonly describe: (callerId: string) => Promise<CallerInfo>;
    private readonly processes: ProcessTable;
    private readonly findApp: (name: string) => Promise<AppRef | null>;
    private readonly now: () => number;
    private readonly timers: Timers;
    private readonly sinks = new ClientSinks();
    private readonly lanes: AppLanes;
    // The agents that made a call since computer use was turned on, or that the helper has a session for.
    private readonly sessions = new Map<string, AgentSession>();
    private lastOrder = 0;
    // The pictures being taken now, so two windows on the same agent cost one capture.
    private readonly frames = new Map<string, Promise<ComputerFrame>>();
    // A chat can start another turn under the same run while a call still waits for an app or a card.
    private readonly pendingCalls = new Set<{ callerId: string }>();
    private cancelPoll: (() => void) | null = null;
    private current: ComputerUseStatus;
    private publishedGrants = '';
    private sequenceCapable = false;
    private screen: DoctorResult['agentScreen'];
    private desktop: DoctorResult['desktop'];
    private generation = 0;
    // How often the person stopped every agent at once, as this run of the helper counts it.
    private stops: { instance: string | undefined; count: number } | null = null;
    private replacing: Promise<void> | null = null;

    constructor(options: ComputerUseOptions) {
        this.home = options.home;
        this.store = options.store;
        this.helper = options.helper;
        this.runOf = options.runOf;
        this.describe = options.describe;
        this.processes = options.processes ?? readProcessTable;
        this.findApp = options.findApp ?? findInstalledApp;
        this.now = options.now ?? Date.now;
        this.timers = options.timers ?? realTimers;
        this.films = new ComputerFilms();
        this.current = this.notRunning();
        this.lanes = new AppLanes({
            now: this.now,
            timers: this.timers,
            held: (nodeId) => (this.sessions.get(nodeId)?.heldCode ?? null) !== null,
            changed: () => this.setStatus(this.current)
        });
        this.approvals = new ComputerApprovals({
            grants: options.store,
            runOf: options.runOf,
            publish: (approvals) => {
                this.sinks.emit({ event: 'computer.approvals', payload: { approvals } });
                for (const session of this.sessions.values()) {
                    session.presence.approvals(approvals);
                }
            },
            grantsChanged: () => this.publishGrants(),
            now: this.now,
            timers: this.timers
        });
    }

    subscribe(clientId: string, sink: SessionSink): () => void {
        return this.sinks.subscribe(clientId, sink);
    }

    get enabled(): boolean {
        return this.store.enabled;
    }

    /* On, and with both grants as the helper last reported them: only then do agents hear of the tools. */
    get usable(): boolean {
        return this.store.enabled && this.current.accessibility === true && this.current.screenRecording === true;
    }

    supportsSequence(): boolean {
        return this.usable && this.current.running && this.sequenceCapable;
    }

    private endTurn(callerId: string): void {
        for (const call of this.pendingCalls) {
            if (call.callerId === callerId) {
                this.pendingCalls.delete(call);
            }
        }

        const session = this.sessions.get(callerId);

        if (session) {
            session.turn = null;
        }
    }

    /* The session of an agent that calls, made on its first call. */
    private sessionOf(callerId: string): AgentSession {
        const known = this.sessions.get(callerId);

        if (known) {
            return known;
        }

        const presence = new SessionPresence({
            nodeId: callerId,
            send: (show) => this.showPresence(session, show),
            words: () => presenceWords(this.store.language),
            alive: () => this.runOf(callerId) !== null,
            onEnd: () => {
                session.turn = null;
                this.lanes.release(callerId, 'gone');
            }
        });
        const session = new AgentSession(callerId, this.helper, presence);
        this.sessions.set(callerId, session);

        return session;
    }

    /* The agents the helper has a session for now, the one that is at it longest first. */
    private get running(): AgentSession[] {
        return [...this.sessions.values()].filter((session) => session.session?.active === true).sort((a, b) => a.order - b.order);
    }

    /* The agent that acts in an app: from its first action there until its turn ends, its node goes, its session ends or another gets the app. */
    holder(bundleId: string): string | null {
        return this.lanes.holder(bundleId);
    }

    pendingApprovals(): ComputerApproval[] {
        return this.approvals.list();
    }

    answer(requestId: string, choice: ComputerApprovalChoice): Promise<boolean> {
        return this.approvals.answer(requestId, choice);
    }

    grants(): ComputerAppGrants {
        return { ...this.store.lasting(), thisTime: this.approvals.thisTimeGrants() };
    }

    /* A person takes a grant back. The next call of an agent in that app asks again, or is looked at for shells again. */
    async revoke(bundleId: string, kind: ComputerRevokeKind, nodeId?: string): Promise<boolean> {
        if (kind !== 'terminal') {
            for (const session of this.sessions.values()) {
                if (kind === 'always' || nodeId === undefined || nodeId === session.nodeId) {
                    session.turn = null;
                }
            }
        }

        const removed =
            kind === 'always'
                ? await this.store.revokeAlways(bundleId)
                : kind === 'terminal'
                  ? await this.store.forgetTerminal(bundleId)
                  : this.approvals.revokeThisTime(bundleId, nodeId);
        this.publishGrants();
        return removed;
    }

    /* What the chats and terminals are doing: for the cursor of an agent at work, and for how long "this time" lasts. */
    observe(event: SessionEvent): void {
        if (event.event === 'session.status') {
            const { sessionId, agent } = event.payload;
            if (agent) {
                if (!inTurn(agent.status)) {
                    this.endTurn(sessionId);
                }

                this.approvals.agentStatus(sessionId, agent.status);
                this.sessions.get(sessionId)?.presence.status(agent.status);
                if (agent.status === 'exited') {
                    this.approvals.forget(sessionId);
                }
            }
        } else if (event.event === 'chat.event') {
            const { chatId, event: chat } = event.payload;
            if (chat.type === 'info') {
                if (!inTurn(chat.info.status)) {
                    this.endTurn(chatId);
                }

                this.approvals.agentStatus(chatId, chat.info.status);
                this.sessions.get(chatId)?.presence.status(chat.info.status);
            }
        }
    }

    /* Hears the end of a turn, the exit of a terminal and the close of a node from the node lifecycle. */
    follow(lifecycle: NodeLifecycle): void {
        lifecycle.on('turnEnded', (chatId, state) => this.turnEnded(chatId, state));
        lifecycle.on('exited', (nodeId) => this.exited(nodeId));
        lifecycle.on('closed', (nodeId) => this.nodeClosed(nodeId));
    }

    /* A turn ending takes back what was given for it, and its agent stops being shown at work. */
    turnEnded(chatId: string, state: 'done' | 'aborted' | 'error'): void {
        this.endTurn(chatId);
        this.approvals.turnEnded(chatId);
        this.sessions.get(chatId)?.presence.turnEnded(state);
    }

    exited(nodeId: string): void {
        this.endTurn(nodeId);
        this.approvals.forget(nodeId);
        this.sessions.get(nodeId)?.presence.closed();
    }

    /* A chat or terminal goes; a chat says nothing to an observer when it does. */
    nodeClosed(nodeId: string): void {
        this.endTurn(nodeId);
        this.approvals.forget(nodeId);
        const session = this.sessions.get(nodeId);

        if (session) {
            this.sessions.delete(nodeId);
            session.presence.closed();
            this.setStatus(this.current);
        }
    }

    /* Asks the helper how it stands. Only a machine with computer use on starts it for that. */
    async refreshStatus(): Promise<ComputerUseStatus> {
        const generation = this.generation;
        const notRunning = this.notRunning();
        if (!this.helper.present) {
            return this.setStatus(notRunning);
        }
        try {
            const doctor = this.store.enabled ? await this.askDoctor(DOCTOR, generation) : await this.helper.ask(DOCTOR, DoctorResultSchema);

            if (generation !== this.generation) {
                return this.current;
            }

            this.noteDoctor(doctor);

            return this.setStatus(doctor === null ? notRunning : { ...runningStatus(doctor), enabled: this.store.enabled });
        } catch (error) {
            if (generation !== this.generation) {
                return this.current;
            }

            return this.setStatus({ ...notRunning, problem: errorText(error) });
        }
    }

    private notRunning(): ComputerUseStatus {
        return { enabled: this.store.enabled, present: this.helper.present, running: false, accessibility: null, screenRecording: null };
    }

    async setEnabled(enabled: boolean, language: string | undefined): Promise<ComputerUseStatus> {
        const changed = enabled !== this.store.enabled;
        await this.store.setEnabled(enabled, language);

        if (changed) {
            this.invalidateDesktop();
        }

        if (enabled) {
            await this.writeOverlay();
            return this.refreshStatus();
        }
        this.approvals.dropAll();
        this.approvals.dropThisTime();
        this.dropSessions();
        await this.helper.quit();
        // Not asked again: the helper answers for a moment after it was told to quit.
        return this.setStatus({ ...this.current, enabled: false, running: false });
    }

    /* From the next app an agent opens on. Turning it off brings back every window that stands there. */
    async setAgentScreen(enabled: boolean): Promise<ComputerUseStatus> {
        await this.store.setAgentScreen(enabled);

        if (!enabled && this.store.enabled && this.screen !== undefined) {
            await this.helper.ask({ command: 'close-agent-screen' }, ClosedScreenSchema);
        }

        return this.setStatus(this.current);
    }

    /* A person's interface language changed: the helper speaks it from its next action or presence on, since it reads the words again for each. */
    async setLanguage(language: string): Promise<void> {
        if (!this.store.enabled || language === this.store.language) {
            return;
        }
        await this.store.setLanguage(language);
        await this.writeOverlay();
    }

    /* macOS lists an app in a pane of Privacy & Security only once it asked for that grant, so the person finds it there to switch on. */
    async requestGrant(grant: ComputerGrant): Promise<ComputerRequestGrantResult> {
        if (!this.store.enabled || !this.helper.present) {
            return this.refreshStatus();
        }
        const generation = this.generation;
        const doctor = await this.askDoctor({ command: 'doctor', prompt: true, grant }, generation);

        if (generation !== this.generation) {
            return this.current;
        }

        this.noteDoctor(doctor);

        return { ...this.setStatus(runningStatus(doctor)), prompted: doctor.asked?.includes(grant) ?? false };
    }

    /* Screen Recording applies to a fresh launch of the helper only, so a person who just granted it gets one without a command. */
    async restart(): Promise<ComputerUseStatus> {
        if (!this.store.enabled || !this.helper.present) {
            return this.refreshStatus();
        }
        this.invalidateDesktop();
        this.dropSessions();
        await this.helper.quitAndWait();
        return this.refreshStatus();
    }

    /* The helper goes, and every session in it. An agent that waits for an app hears so. */
    private dropSessions(): void {
        for (const session of this.sessions.values()) {
            session.presence.drop();
            session.session = null;
            session.turn = null;
        }

        if (!this.store.enabled) {
            this.sessions.clear();
        }

        this.lanes.drop();
    }

    /* A person's press on a node whose agent is at work, or on all of them at once, which the helper takes as a press in its own menu. */
    async control(action: ComputerControlAction, nodeId?: string): Promise<ComputerUseStatus> {
        if (!this.store.enabled) {
            return this.current;
        }

        const session = nodeId === undefined ? null : this.sessions.get(nodeId);

        if (session === undefined) {
            return this.current;
        }

        if (action === 'toAgentScreen' && (session === null || !this.store.agentScreen)) {
            return this.current;
        }

        for (const pressed of session === null ? this.sessions.values() : [session]) {
            if (action !== 'resume' && pressed.turn) {
                pressed.turn.reference = null;
            }
        }

        const request: HelperRequest = { command: PRESSES[action] };
        const reply = session === null ? await this.helper.ask(request, PressResultSchema) : await session.ask(request, PressResultSchema);
        this.noteSessions(reply);
        return this.setStatus(this.current);
    }

    /*
     * How the window looks that this agent works in. A window nobody asks for is never captured. A lock ends the
     * session, so an agent without one is only looked at while the Mac was last seen locked.
     */
    frame(payload: ComputerFramePayload): Promise<ComputerFrame> {
        const session = this.watchable(payload.nodeId);

        if (session === null) {
            return Promise.resolve(NO_FRAME);
        }

        const key = JSON.stringify([payload.nodeId, payload.width, payload.since]);
        const asked = this.frames.get(key);

        if (asked !== undefined) {
            return asked;
        }

        const { width, since } = payload;
        const frame = session
            .ask({ command: 'view', width, ...(since === undefined ? {} : { since }) }, ViewResultSchema)
            .then(frameOf)
            .finally(() => this.frames.delete(key));
        this.frames.set(key, frame);

        return frame;
    }

    /* The same window as live video, until the client unwatches or goes. */
    watch(clientId: string, { watchId, nodeId, width }: ComputerWatchPayload): Promise<void> {
        const session = this.watchable(nodeId);

        if (session === null) {
            throw new ComputerRefusal('computer-not-at-work', 'No agent operates an app there now');
        }

        return this.films.watch(clientId, watchId, session, width);
    }

    /* The agent whose window may be shown, or null while there is none to see. */
    private watchable(nodeId: string): AgentSession | null {
        const session = this.sessions.get(nodeId);
        const seen = session?.session?.active === true || this.desktop?.unavailable === true;

        return this.store.enabled && session !== undefined && seen ? session : null;
    }

    /* The icon of an app, as long as the helper runs. */
    async icon(app: string): Promise<string | null> {
        if (!this.store.enabled) {
            return null;
        }

        return (await this.helper.ask({ command: 'icon', app }, IconResultSchema))?.image ?? null;
    }

    /* Writes the pill's words for a helper that is on, and asks it for the grants so agents hear of the tools without a client asking first. */
    async start(): Promise<void> {
        if (this.store.enabled) {
            await this.writeOverlay();
            void this.refreshStatus();
        }
    }

    /* The daemon stops, and the helper with it: nobody is left to ask it anything. */
    async stop(): Promise<void> {
        this.invalidateDesktop();
        this.cancelPoll?.();
        this.cancelPoll = null;
        this.films.stop();
        await this.helper.quit();
    }

    /* Every app that runs, with how this caller stands with it. Asks nothing of a person and needs no hold on the Mac. */
    async apps(callerId: string): Promise<AppsOutcome> {
        const { doctor, generation } = await this.ready(this.sessionOf(callerId));
        this.refuseOnceIfStopped(this.sessionOf(callerId));
        const { apps } = await this.listApps(generation);
        const rows = await this.processes();
        const run = this.runOf(callerId);
        const listed = await Promise.all(
            apps.map(async (app): Promise<ListedApp> => {
                if (app.bundleId === undefined) {
                    return { app, access: 'no-bundle-id' };
                }
                if (await this.isTerminal(app.bundleId, app.name, app.pid, rows)) {
                    return { app, access: 'terminal' };
                }
                return { app, access: run === null ? 'ask' : this.approvals.standing(callerId, run, app.bundleId) };
            })
        );
        this.checkDesktop(generation);

        return { apps: listed, doctor };
    }

    /*
     * How a state reads to the agent that got it: whole, or only what changed against the last whole
     * tree it got for that app. Either way this tree is the one the next is told against.
     */
    treeView(callerId: string, state: StateResult, want: 'full' | 'diff'): TreeView {
        const { trees } = this.sessionOf(callerId);
        const key = state.app.bundleId ?? String(state.app.pid);
        const after = rememberTree(state);
        const view: TreeView = want === 'full' ? { kind: 'full', reason: null } : diffTree(trees.get(key), after);
        trees.set(key, after);
        return view;
    }

    /*
     * `state` answers with the tree and the picture, `read` with one element whole, `wait` with whether it
     * happened and the state after; every other command with what it did. `holdMs` is how long the call
     * may wait for another agent to let go of the app, a card and the person's pause together; without
     * it the call holds the default for a card or a pause, and an app another agent acts in refuses at once.
     */
    async operate(callerId: string, command: 'state', query: string, input: OperateInput, holdMs?: number): Promise<StateResult>;
    async operate(callerId: string, command: 'read', query: string, input: OperateInput, holdMs?: number): Promise<ReadResult>;
    async operate(callerId: string, command: 'wait', query: string, input: OperateInput, holdMs?: number): Promise<WaitResult>;
    async operate(
        callerId: string,
        command: Exclude<AppCommand, 'state' | 'read' | 'wait'>,
        query: string,
        input: OperateInput,
        holdMs?: number
    ): Promise<ActionResult>;
    async operate(callerId: string, command: AppCommand, query: string, input: OperateInput, holdMs?: number): Promise<HelperAnswer> {
        const session = this.sessionOf(callerId);

        if (session.sequencing) {
            throw sequenceRunsRefusal();
        }

        const call = { callerId };
        this.pendingCalls.add(call);
        session.presence.calling();

        try {
            return await this.operateNow(call, session, command, query, input, Math.min(holdMs ?? APPROVAL_WAIT_MS, MAX_HOLD_MS), holdMs !== undefined);
        } finally {
            this.pendingCalls.delete(call);
            session.presence.acted();
        }
    }

    private async operateNow(
        call: { callerId: string },
        session: AgentSession,
        command: AppCommand,
        query: string,
        input: OperateInput,
        holdMs: number,
        waits: boolean
    ): Promise<HelperAnswer> {
        // One budget for the line, the card and the person's pause together, so a held call still ends inside the CLI's own limit.
        const { callerId } = call;
        const started = this.now();
        const deadline = started + holdMs;
        const { doctor, generation } = await this.ready(session);
        this.refuseOnceIfStopped(session);
        const run = this.runOf(callerId);
        if (!this.pendingCalls.has(call) || run === null) {
            throw notInSessionRefusal();
        }
        const { app, pid } = await this.target(command, query, generation);
        if (await this.isTerminal(app.bundleId, app.name, pid, pid === null ? [] : await this.processes())) {
            throw terminalRefusal(app.name);
        }
        const caller = await this.describe(callerId);
        const ask = { callerId, run, app, command, caller };
        session.tag = { name: caller.nodeTitle ?? (caller.surface === 'chat' ? 'Chat' : 'Terminal'), color: caller.color };
        const acts = !READING.has(command);
        this.checkDesktop(generation);

        if (!this.pendingCalls.has(call) || this.runOf(callerId) !== run) {
            throw notInSessionRefusal();
        }

        if (acts && !this.lanes.free(app.bundleId, callerId)) {
            if (!waits) {
                throw await this.busy(app);
            }
            // The card goes up while the agent is in line, so the person can answer before the app is free.
            if (this.approvals.raiseAhead(ask) === 'declined') {
                throw declinedRefusal(app.name);
            }
            await this.waitForApp(session, app, deadline);
        }
        session.presence.begin();
        const outcome = await this.approvals.ask(ask, Math.max(0, deadline - this.now()));
        if (outcome === 'waiting') {
            throw new ComputerRefusal(
                'awaiting-approval',
                `A card asking the person to let you operate ${app.name} is up in Ruimte; tell them, then call again with wait 40, which holds until they answer`
            );
        }
        if (outcome === 'declined') {
            throw declinedRefusal(app.name);
        }
        await this.holdWhileHeld(session, deadline);
        // Only from here on, so a card nobody answers keeps no other agent out of the app.
        if (acts && !this.lanes.take(app.bundleId, callerId)) {
            if (!waits) {
                throw await this.busy(app);
            }

            await this.waitForApp(session, app, deadline);
        }
        // Waiting for the app or a grant may have outlasted the turn, or another command may have
        // started a sequence in the meantime. Claim no new session on behalf of that delayed call.
        if (session.sequencing) {
            throw sequenceRunsRefusal();
        }

        this.refuseOnceIfStopped(session);
        this.checkDesktop(generation);

        if (!this.pendingCalls.has(call) || !session.presence.working || this.runOf(callerId) !== run) {
            throw notInSessionRefusal();
        }

        if (acts && command !== 'open' && this.lanes.outdated(app.bundleId, callerId)) {
            throw outdatedRefusal(app.name);
        }

        if (!this.approvals.allowed(callerId, run, app.bundleId)) {
            throw declinedRefusal(app.name);
        }

        if (session.turn?.run !== run) {
            session.turn = { callerId, run, sessionID: randomUUID(), desktopToken: doctor.desktop?.token, reference: null };
        }

        const { turn } = session;
        const action = ++session.actionNumber;
        turn.reference = null;

        const request: HelperRequest = {
            ...input,
            sessionID: turn.sessionID,
            desktopToken: turn.desktopToken,
            ...(command === 'wait' && input.timeout !== undefined ? { timeout: waitSliceS(input.timeout, started, this.now()) } : {}),
            command,
            app: pid === null ? app.bundleId : String(pid),
            ...(command === 'open' && this.store.agentScreen ? { agentScreen: true } : {})
        };

        const expires = Math.min(started + CALL_BUDGET_MS, this.now() + answerWithinMs(request));
        request.deadlineMs = expires;
        const checkAccess = (): void => {
            this.refuseOnceIfStopped(session);
            this.checkDesktop(generation);

            if (!this.approvals.allowed(callerId, run, app.bundleId)) {
                throw declinedRefusal(app.name);
            }

            if (session.turn !== turn || (acts && this.holder(app.bundleId) !== callerId) || this.runOf(callerId) !== run) {
                throw notInSessionRefusal();
            }

            const held = session.heldCode;

            if (held !== null) {
                throw new ComputerRefusal(held, HELD_WORDS[held]);
            }
        };

        const canSend = (): void => {
            checkAccess();

            if (this.now() >= expires) {
                throw new ComputerRefusal('timeout', 'The call expired before it could be sent. Read a fresh computer_state.');
            }
        };

        if (command === 'state') {
            const state = await this.act(session, app, command, deadline, checkAccess, () => session.ask(request, StateResultSchema, canSend));

            const eligible =
                action === session.actionNumber &&
                turn === session.turn &&
                this.supportsSequence() &&
                input.screenshot === false &&
                !input.front &&
                input.find === undefined &&
                input.within === undefined &&
                this.runOf(callerId) === run &&
                this.approvals.allowed(callerId, run, app.bundleId);

            const reference = eligible ? sequenceReference(state, app.bundleId, pid, this.now()) : null;
            delete state.sequenceToken;
            delete state.sequenceElements;

            if (reference) {
                turn.reference = reference;
                state.sequenceToken = reference.reference;
                state.sequenceElements = [...reference.elements];
            }

            return state;
        }

        const result = await this.act<HelperAnswer>(session, app, command, deadline, checkAccess, () => session.ask(request, ANSWER_SCHEMAS[command], canSend));
        // An app that did not run until now is checked once it does, before its tree or anything else of it goes back.
        if (command === 'open' && pid === null && result.app?.bundleId !== undefined) {
            if (await this.isTerminal(result.app.bundleId, result.app.name, result.app.pid, await this.processes())) {
                throw terminalRefusal(result.app.name);
            }

            checkAccess();
        }

        return result;
    }

    /* A sequence can only follow this agent's own unfiltered state. The hold covers all the steps,
     * including their checks, so another call of this agent cannot change its snapshot in the helper in between. */
    async sequence(callerId: string, query: string, reference: string, steps: readonly SequenceStep[]): Promise<SequenceResult> {
        if (!this.enabled) {
            throw offRefusal();
        }

        const session = this.sessionOf(callerId);
        this.refuseOnceIfStopped(session);

        if (!this.supportsSequence()) {
            throw new ComputerRefusal('unavailable', 'This computer use helper cannot run a sequence. Use individual actions');
        }

        if (session.sequencing || session.presence.hasActionInFlight) {
            throw new ComputerRefusal('busy', 'Another action is still running. Wait for its result and read a fresh computer_state');
        }

        const { turn } = session;
        const bound = turn?.reference;

        if (!turn || !bound || bound.reference !== reference) {
            throw new ComputerRefusal('stale-state', 'Read a fresh computer_state with no_screenshot on this turn before running a sequence');
        }

        const validated = checkedSteps(bound, steps);
        const app = { name: session.app?.name ?? query, bundleId: bound.bundleId };

        if (!this.lanes.take(app.bundleId, callerId)) {
            throw await this.busy(app);
        }

        if (this.lanes.outdated(app.bundleId, callerId)) {
            throw outdatedRefusal(app.name);
        }

        const check = (): void => this.checkSequence(session, turn, bound);
        check();
        session.sequencing = true;
        session.presence.calling();
        session.presence.acting();
        const acted = this.lanes.acting(app.bundleId, callerId);

        try {
            const result = await runSequence({
                turn,
                reference: bound,
                steps: validated,
                helper: session,
                now: this.now,
                timers: this.timers,
                check,
                verify: (guard) => this.verifySequence(session, query, bound, guard),
                call: (work) => this.call(session, work),
                words: agentWords
            });

            if (session.stopped) {
                session.stopped = false;
                result.reason = STOPPED_WORDS;
                result.state = null;
            }

            return result;
        } finally {
            turn.reference = null;
            session.sequencing = false;
            acted();
            session.presence.answered();
            session.presence.acted();
        }
    }

    private checkSequence(session: AgentSession, turn: ComputerTurn, bound: SequenceReference): void {
        if (!this.enabled) {
            throw offRefusal();
        }

        const { callerId, run } = turn;
        this.refuseOnceIfStopped(session);
        const held = session.heldCode;

        if (held !== null) {
            throw new ComputerRefusal(held, HELD_WORDS[held]);
        }

        if (!this.approvals.allowed(callerId, run, bound.bundleId)) {
            throw declinedRefusal(bound.bundleId);
        }

        if (
            session.turn !== turn ||
            turn.reference !== bound ||
            this.holder(bound.bundleId) !== callerId ||
            this.runOf(callerId) !== run ||
            !this.supportsSequence() ||
            !session.session?.active ||
            this.now() >= bound.expires
        ) {
            throw new ComputerRefusal('stale-state', 'The state or session expired. Read a fresh computer_state before continuing');
        }
    }

    /* Check again before each write and before the final read. Do not start a helper, ask for more
     * permission, or wait out an interruption on the strength of an earlier window. */
    private async verifySequence(session: AgentSession, query: string, bound: SequenceReference, guard: () => void): Promise<void> {
        const doctor = await this.call(session, () => this.helper.ask(DOCTOR, DoctorResultSchema, guard));
        guard();
        this.noteDoctor(doctor);
        this.setStatus(doctor ? runningStatus(doctor) : this.notRunning());

        if (doctor?.desktop?.unavailable) {
            throw desktopRefusal(true);
        }

        if (doctor && (!doctor.accessibility.granted || !doctor.screenRecording.granted)) {
            throw new ComputerRefusal('not-granted', 'The helper lost its macOS permissions. Only a person can restore them in Computer Use settings');
        }

        guard();

        if (doctor?.instance !== undefined && doctor.instance !== bound.instance) {
            throw new ComputerRefusal('stale-state', 'Ruimte Computer Use restarted. Read a fresh computer_state');
        }

        const listed = await this.call(session, () => this.helper.ask({ command: 'apps', desktopToken: doctor?.desktop?.token }, AppsResultSchema, guard));
        guard();
        const target = resolveApp(query, listed?.apps ?? []);

        if (target.kind !== 'running' || target.app.pid !== bound.pid || target.app.bundleId !== bound.bundleId) {
            throw new ComputerRefusal('stale-state', 'The app or process does not match the state. Read a fresh computer_state');
        }

        const rows = await this.processes();
        guard();

        if (await this.isTerminal(bound.bundleId, target.app.name, bound.pid, rows)) {
            throw terminalRefusal(target.app.name);
        }
    }

    /* Holds a call in line until the app is this agent's, and refuses once its budget is spent or its session went without a word. */
    private async waitForApp(session: AgentSession, app: AppRef, deadline: number): Promise<void> {
        const { nodeId } = session;

        while (!this.lanes.take(app.bundleId, nodeId)) {
            const left = deadline - this.now();
            if (left <= 0) {
                throw await this.busy(app);
            }
            const outcome = await new Promise<LineOutcome | 'timeout'>((settle) => {
                let cancel = (): void => undefined;
                const leave = this.lanes.wait(app.bundleId, nodeId, (lineOutcome) => {
                    cancel();
                    settle(lineOutcome);
                });
                cancel = this.timers.set(() => {
                    leave();
                    settle('timeout');
                }, left);
            });
            if (outcome === 'yours') {
                return;
            }
            if (outcome === 'timeout') {
                throw await this.busy(app);
            }
            if (outcome === 'gone') {
                throw notInSessionRefusal();
            }
            if (!this.store.enabled) {
                throw offRefusal();
            }
            this.refuseOnceIfStopped(session);
        }
    }

    private async busy(app: AppRef): Promise<ComputerRefusal> {
        const holder = this.lanes.holder(app.bundleId);
        const caller = holder === null ? null : await this.describe(holder).catch(() => null);
        return busyRefusal(app.name, caller?.nodeTitle ?? null);
    }

    private async listApps(generation: number): Promise<{ apps: RunningApp[] }> {
        const request: HelperRequest = { command: 'apps', desktopToken: this.desktop?.token };
        const reply = await this.call(null, () => this.helper.ask(request, AppsResultSchema, () => this.checkDesktop(generation)));
        this.checkDesktop(generation);

        if (!reply) {
            throw desktopRefusal(false);
        }

        return reply;
    }

    private async target(command: AppCommand, query: string, generation: number): Promise<{ app: AppRef; pid: number | null }> {
        const { apps } = await this.listApps(generation);
        const resolved = resolveApp(query, apps);
        if (resolved.kind === 'ambiguous') {
            throw new ComputerRefusal('ambiguous-app', `More than one app that runs is called ${query}; name one by its pid`, resolved.matches.map(appLine));
        }
        if (resolved.kind === 'running') {
            const { app } = resolved;
            if (app.bundleId === undefined) {
                throw new ComputerRefusal('no-bundle-id', `${app.name} has no bundle id, and a person lets an agent into an app by its bundle id`);
            }
            return { app: { name: app.name, bundleId: app.bundleId }, pid: app.pid };
        }
        if (command !== 'open') {
            throw new ComputerRefusal('unknown-app', `No app that runs is called ${query}; open starts one`, [
                ...apps.map(appLine),
                'see\tcomputer_open <app>\tstarts an app by the file name of its bundle or its bundle id'
            ]);
        }
        // An app may be called `zoom.us`, so the text is a bundle id only once no app has that name.
        const named = /^[\w-]+(\.[\w-]+)+$/.test(query) && !query.toLowerCase().endsWith('.app') ? { name: query, bundleId: query } : null;
        const installed = (await this.findApp(query)) ?? named;
        if (installed === null) {
            throw new ComputerRefusal(
                'unknown-app',
                `No app called ${query} is in /Applications, /System/Applications or ~/Applications; name it by its bundle id`,
                [APPS_SEE]
            );
        }
        return { app: installed, pid: null };
    }

    /*
     * Whether an app is a terminal: a known terminal app, seen running shells once, or doing so now. One
     * seen now is remembered. Ruimte never is: its shells run under the daemon.
     */
    private async isTerminal(bundleId: string, name: string, pid: number | null, rows: readonly ProcessRow[]): Promise<boolean> {
        if (RUIMTE_BUNDLE_IDS.has(bundleId)) {
            return false;
        }
        if (isKnownTerminal(bundleId) || this.store.knownTerminal(bundleId)) {
            return true;
        }
        if (pid === null || !runsShells(pid, rows)) {
            return false;
        }
        await this.store.rememberTerminal(bundleId, name);
        this.publishGrants();
        return true;
    }

    /* One app command, after the last check on who acts in the app. */
    private async act<Result>(
        session: AgentSession,
        app: AppRef,
        command: AppCommand,
        deadline: number,
        checkAccess: () => void,
        work: () => Promise<Result | null>
    ): Promise<Result> {
        session.app = app;
        session.presence.acting();
        const acted = READING.has(command) ? null : this.lanes.acting(app.bundleId, session.nodeId);
        const unread = command === 'state' ? this.lanes.reading(app.bundleId, session.nodeId) : null;
        let result: Result | null;
        try {
            result = await this.call(session, work).finally(() => {
                acted?.();
                session.presence.answered();
            });
            checkAccess();

            if (result === null) {
                throw desktopRefusal(false);
            }
        } catch (error) {
            unread?.();
            // A refused action, such as a stale element, is routine: the agent reads the refusal and recovers, so the person sees no error.
            const code = error instanceof ComputerRefusal ? error.code : null;
            if (code === 'stopped') {
                // This refusal is how the agent hears of the stop, so its next call is not refused for it again.
                session.stopped = false;
            }
            if (personHoldOfCode(code) !== null) {
                // Never sent again: the person may have cut it off halfway, so the agent reads the state first.
                await this.heldUntil(session, deadline);
            }
            throw error;
        }
        this.heard(session, { active: true, mode: 'running', stopped: false });
        return result;
    }

    /* Holds a call while the person holds this agent, for what is left of its budget, and refuses once that is spent. */
    private async holdWhileHeld(session: AgentSession, deadline: number): Promise<void> {
        const held = await this.heldUntil(session, deadline);
        if (held !== null) {
            throw new ComputerRefusal(held, HELD_WORDS[held]);
        }
    }

    /* How the person still holds the agent at the deadline, or null once they gave it back; asks the helper again every so often. */
    private async heldUntil(session: AgentSession, deadline: number): Promise<PersonHoldCode | null> {
        for (let held = session.heldCode; held !== null; held = session.heldCode) {
            const left = deadline - this.now();
            if (left <= 0) {
                return held;
            }
            await new Promise<void>((settle) => this.timers.set(settle, Math.min(HOLD_POLL_MS, left)));
            await this.readSessions();
        }
        return null;
    }

    /* `ours` is a session this machine ended itself, with `done` or `end`, which the agent already let go of. */
    private heard(session: AgentSession, next: HelperSession | null, ours = false): void {
        this.noteSession(session, next, ours);
        this.setStatus(this.current);
    }

    private noteSession(session: AgentSession, next: HelperSession | null, ours = false): void {
        const before = session.session;
        const stoppedNow = next?.stopped === true && before?.stopped !== true;
        const endedNow = before?.active === true && next?.active !== true;
        session.session = next;

        if (next?.active === true && before?.active !== true) {
            session.order = ++this.lastOrder;
        }

        if (next?.active !== true) {
            session.app = null;
        }

        if (session.turn && (!next?.active || next.mode !== 'running')) {
            session.turn.reference = null;
        }

        if (stoppedNow) {
            this.personStopped(session);
        } else if (endedNow && !ours) {
            session.presence.helperEnded();
        }
    }

    /* Every session as the helper reports them; an agent it does not name has none. */
    private noteSessions(reply: HelperSessions | null): void {
        if (this.countsStopOfAll(reply)) {
            for (const session of this.sessions.values()) {
                session.session = reply?.sessions?.find((candidate) => candidate.agent === session.nodeId) ?? null;

                if (!session.knowsStop) {
                    this.personStopped(session);
                }

                session.knowsStop = false;
            }

            return;
        }

        for (const session of this.sessions.values()) {
            session.knowsStop = false;
            this.noteSession(session, reply?.sessions?.find((candidate) => candidate.agent === session.nodeId) ?? null);
        }
    }

    /* Whether the person stopped every agent since the last reply, which reaches the ones without a session of their own too. */
    private countsStopOfAll(reply: HelperSessions | null): boolean {
        if (reply?.stops === undefined) {
            return false;
        }

        const { stops: before } = this;
        this.stops = { instance: reply.instance, count: reply.stops };

        return before !== null && reply.stops > (before.instance === reply.instance ? before.count : 0);
    }

    /*
     * The person stopped an agent, from the menu, a key or Ruimte. It hears so once, on its next call,
     * whatever that is; a call in line hears it at once. The helper forgets the stop, so an agent that
     * heard it may start again.
     */
    private personStopped(session: AgentSession): void {
        session.stopped = true;
        session.knowsStop = true;
        session.app = null;
        session.turn = null;
        this.approvals.dropThisTime(session.nodeId);
        session.presence.drop();
        this.lanes.release(session.nodeId, 'dropped');
        session.clearing = session
            .ask({ command: 'clear-stop' }, PressResultSchema)
            .then((reply) => {
                this.noteSessions(reply);
                this.setStatus(this.current);
            })
            .catch((error: unknown) => console.warn(`Clearing the stop of the computer use helper failed: ${errorText(error)}`));
    }

    private refuseOnceIfStopped(session: AgentSession): void {
        if (session.stopped) {
            session.stopped = false;
            throw new ComputerRefusal('stopped', STOPPED_WORDS);
        }
    }

    private async showPresence(session: AgentSession, show: PresenceShow): Promise<void> {
        const request: HelperRequest = {
            command: 'presence',
            state: show.state,
            ...(show.label === undefined ? {} : { step: show.label }),
            ...(show.ends ? { ends: true } : {})
        };
        const settles = show.state === 'done' || show.state === 'end' || show.ends === true;
        let reply;
        try {
            reply = await session.ask(request, PresenceResultSchema);
        } catch (error) {
            if (error instanceof HelperFailure && error.helperCode === 'stopped') {
                this.heard(session, { active: false, mode: 'running', stopped: true });
            }
            throw error;
        }
        if (reply === null || !reply.session) {
            this.heard(session, reply === null ? null : { active: false, mode: 'running', stopped: false }, reply !== null && settles);
            return;
        }
        // The helper ends a session once `done` has faded, so it runs no more as far as anyone should show.
        this.heard(session, { active: !settles, mode: reply.mode, stopped: false }, settles);
    }

    /* On, present and able to read another app; anything short of that is refused before an app is named. */
    private async ready(session: AgentSession): Promise<{ doctor: DoctorResult; generation: number }> {
        if (!this.store.enabled) {
            throw offRefusal();
        }
        const generation = this.generation;
        const doctor = await this.call(session, () => this.askDoctor(DOCTOR, generation));
        this.checkDesktop(generation);
        this.noteDoctor(doctor);
        this.setStatus(runningStatus(doctor));
        const missing = [...(doctor.accessibility.granted ? [] : ['Accessibility']), ...(doctor.screenRecording.granted ? [] : ['Screen Recording'])];
        if (missing.length > 0) {
            throw new ComputerRefusal(
                'not-granted',
                `Ruimte Computer Use does not have the ${missing.join(' and ')} ${missing.length === 1 ? 'permission' : 'permissions'} yet; only a person grants ${missing.length === 1 ? 'it' : 'them'}, in the Computer use settings of Ruimte`
            );
        }
        const current = this.generation;
        await session.clearing;
        this.checkDesktop(current);

        if (doctor.desktop?.unavailable) {
            throw desktopRefusal(true);
        }

        return { doctor, generation: current };
    }

    /*
     * How the helper stands, starting it when it does not run. One that knows no sessions was started by an
     * older Ruimte and outlived its update, so it makes way for the one that is installed now.
     */
    private async askDoctor(request: HelperRequest, generation: number): Promise<DoctorResult> {
        const canSend = (): void => this.checkDesktop(generation);
        const doctor = await this.helper.request(request, DoctorResultSchema, canSend);

        if (doctor.sessions !== undefined) {
            return doctor;
        }

        this.replacing ??= this.helper.quitAndWait().finally(() => {
            this.replacing = null;
        });
        await this.replacing;
        const replaced = await this.helper.request(request, DoctorResultSchema, canSend);

        if (replaced.sessions === undefined) {
            throw new HelperFailure('helper-invalid', 'Ruimte Computer Use is out of date. Install Ruimte again to update it');
        }

        return replaced;
    }

    /* A helper that said no, in words for the agent; one that could not be reached is the machine's failure. */
    private async call<Result>(session: AgentSession | null, work: () => Promise<Result>): Promise<Result> {
        const generation = this.generation;

        try {
            return await work();
        } catch (error) {
            if (!(error instanceof HelperFailure) || error.code !== 'helper-error') {
                throw error;
            }
            const hold = personHoldOfCode(error.helperCode);
            if (hold !== null) {
                if (session) {
                    this.heard(session, { active: true, mode: hold, stopped: false });
                }

                throw new ComputerRefusal(PERSON_HOLD_CODES[hold], HELD_WORDS[PERSON_HOLD_CODES[hold]]);
            }
            if (error.helperCode === 'stopped') {
                if (session) {
                    this.heard(session, { active: false, mode: 'running', stopped: true });
                }

                throw new ComputerRefusal('stopped', STOPPED_WORDS);
            }
            if (error.helperCode === 'needs-front') {
                throw new ComputerRefusal('needs-front', agentWords(error.message));
            }
            if (error.helperCode === 'desktop-unavailable' || error.helperCode === 'desktop-changed') {
                if (generation === this.generation) {
                    this.invalidateDesktop();
                }

                throw desktopRefusal(error.helperCode === 'desktop-unavailable');
            }
            if (error.helperCode === 'timeout') {
                throw new ComputerRefusal('timeout', agentWords(error.message));
            }
            throw new ComputerRefusal('app-refused', agentWords(error.message));
        }
    }

    private setStatus(status: ComputerUseStatus): ComputerUseStatus {
        const sessions = (status.running ? this.running : []).map(({ nodeId, session, app }) => ({ nodeId, mode: session!.mode, app }));
        const waiting = this.lanes.waiting;
        const first = sessions[0];
        const next: ComputerUseStatus = {
            ...status,
            // What a client older than `sessions` reads: the agent that is at it longest.
            session: first === undefined ? null : { mode: first.mode, nodeId: first.nodeId },
            sessions
        };
        if (waiting.length > 0) {
            next.waiting = waiting;
            next.waitingFor = this.lanes.line.map(({ holder, ...place }) => ({
                ...place,
                holder: holder === null ? null : { nodeId: holder, title: this.sessions.get(holder)?.tag.name ?? null }
            }));
        } else {
            delete next.waiting;
            delete next.waitingFor;
        }
        if (this.screen !== undefined) {
            next.agentScreen = { enabled: this.store.agentScreen, problem: this.screen.available ? null : (this.screen.problem ?? 'unsupported') };
        } else {
            delete next.agentScreen;
        }
        if (JSON.stringify(next) !== JSON.stringify(this.current)) {
            this.current = next;
            this.sinks.emit({ event: 'computer.status', payload: next });
        }
        this.pollWhileSession();
        return this.current;
    }

    /* Tells every client the list, once per change, whichever path changed it. */
    private publishGrants(): void {
        const grants = this.grants();
        const text = JSON.stringify(grants);
        if (text !== this.publishedGrants) {
            this.publishedGrants = text;
            this.sinks.emit({ event: 'computer.grants', payload: grants });
        }
    }

    private pollWhileSession(): void {
        if (!this.current.session) {
            this.cancelPoll?.();
            this.cancelPoll = null;
            return;
        }
        if (this.cancelPoll !== null) {
            return;
        }
        this.cancelPoll = this.timers.set(() => {
            this.cancelPoll = null;
            void this.readSessions();
        }, SESSION_POLL_MS);
    }

    /* Asks a running helper how its sessions stand; a helper that cannot be reached has none. */
    private async readSessions(): Promise<void> {
        const generation = this.generation;
        const doctor = await this.helper.ask(DOCTOR, DoctorResultSchema).catch(() => null);

        if (generation === this.generation) {
            this.noteDoctor(doctor);
        }

        this.setStatus(this.current);
    }

    private noteDoctor(doctor: DoctorResult | null): void {
        const desktop = doctor?.desktop;

        if (this.desktop?.token !== desktop?.token || this.desktop?.unavailable !== desktop?.unavailable) {
            this.invalidateDesktop();
            this.desktop = desktop;
        }

        this.sequenceCapable = doctor?.ready === true && doctor.sequence === true;
        this.screen = doctor?.agentScreen;
        this.noteSessions(doctor);
    }

    private invalidateDesktop(): void {
        this.generation++;

        for (const session of this.sessions.values()) {
            session.turn = null;
            session.trees.clear();
        }
    }

    private checkDesktop(generation: number): void {
        if (!this.enabled) {
            throw offRefusal();
        }

        if (this.generation !== generation) {
            throw desktopRefusal(false);
        }
    }

    private async writeOverlay(): Promise<void> {
        const config = overlayWords(this.store.language);

        await writeHelperFile(join(helperDirectory(this.home), 'overlay.json'), `${JSON.stringify(config)}\n`);
    }
}
