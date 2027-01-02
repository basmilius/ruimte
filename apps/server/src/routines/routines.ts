import { createHash } from 'node:crypto';
import { isAbsolute, resolve } from 'node:path';
import { narrowerMode } from '@adecore/agents/providers';
import { isWithin } from '@adecore/utils/path';
import {
    chatActivity,
    dueTimesBetween,
    isDeclined,
    isPastOnce,
    nextDue,
    ROUTINE_LIMITS,
    ROUTINE_RUNS_PERIOD_MS,
    wallTimeOf,
    zonedTime,
    type AgentRoutine,
    type ArtifactProvenance,
    type ChatInfo,
    type ProjectAccounts,
    type Routine,
    type RoutineEntry,
    type RoutineGetResult,
    type RoutineListResult,
    type RoutineLocal,
    type RoutineMadeBy,
    type RoutineRun,
    type RoutineRunKind,
    type RoutineRunNowResult,
    type RoutineRunsPayload,
    type RoutineRunState,
    type RoutineSkip,
    type RuntimeMode
} from '@ruimte/contracts';
import { PUBLISHED_INLINE_NOTE } from '../context/context-note.ts';
import { errorText } from '../error-text.ts';
import type { OutboxWork, RoutineRunEntry } from '../outbox/outbox.ts';
import { freshId } from '../projects/ids.ts';
import type { RoutineAuthorStore, RoutineRunStore } from './routine-runs.ts';
import { RoutineError, type RoutinesDocument, type RoutineStore, type StoredRoutine } from './routine-store.ts';

/* A run that comes this much after its time made up for a time the machine slept or was off through. */
const CATCH_UP_AFTER_MS = 5 * 60_000;

// How soon a due run whose files could not be read is tried again: each wait as long as the run is late, between these two.
const REREAD_MIN_MS = 60_000;
const REREAD_MAX_MS = 60 * 60_000;

// How far back a list reads runs: the week a person looks at and the one before it.
const LISTED_RUNS_MS = 15 * 24 * 60 * 60_000;

const OUTPUT_CAP_BYTES = 4 * 1024 * 1024;

/* What starts the chat of an agent run; the daemon puts it in the project as a hidden agent of the routine and owes its start through the outbox. */
export interface AgentRunStart {
    projectId: string;
    folder: string;
    chatId: string;
    routine: AgentRoutine;
    account?: string;
    prompt: string;
    brief: string;
}

export interface CommandResult {
    exitCode: number;
    output: Uint8Array;
}

/* What a command or launch run started. `ended` also resolves after a `stop`, with what was printed until then. */
export interface StartedCommand {
    ended: Promise<CommandResult>;
    stop(): Promise<void>;
}

export interface RoutineLaunches {
    /* Whether a start waits on nobody; a group counts once every launch it starts is approved. */
    approved(projectId: string, launchId: string): Promise<boolean>;

    /*
     * Starts a launch as an agent would. `ended` resolves once everything it started has ended, with the text of the
     * terminals; for a service that is once it stops, so its routine stays busy until then.
     */
    run(projectId: string, launchId: string): Promise<({ outcome: 'started' } & StartedCommand) | { outcome: 'held' | 'busy' }>;
}

interface RoutineDeps {
    store: Pick<RoutineStore, 'read' | 'fresh' | 'toRun' | 'put' | 'setLocal' | 'remove'>;
    runs: RoutineRunStore;
    authors: RoutineAuthorStore;
    approvals: { has(folder: string, key: string, digest: string): boolean; approve(folder: string, key: string, digest: string): Promise<void> };
    /* Every project in the machine's register, open or not. */
    projects(): Promise<Array<{ projectId: string; name: string; folder: string }>>;
    outbox: {
        enqueue(projectId: string, target: string, work: OutboxWork, notBefore?: number): Promise<void>;
        ofKind(kind: 'routine-run'): RoutineRunEntry[];
        remove(id: string): Promise<void>;
    };
    agents: {
        start(start: AgentRunStart): Promise<void>;
        info(chatId: string): ChatInfo | undefined;
        starting(chatId: string): boolean;
        /* Opens a turn in a chat a person already has; false while it is in one, or gone. */
        continueIn(chatId: string, message: RunMessage, routine: AgentRoutine): Promise<boolean>;
        exists(chatId: string): Promise<boolean>;
        /* Sets a chat that exists to the model, mode and account of the routine as it stands now; false when that takes a new chat. */
        adapt(chatId: string, routine: AgentRoutine, account: string | undefined): boolean;
        /* Ends the turn and the CLI of a run's chat, or the start it still owes, and keeps the conversation. */
        stop(chatId: string, reason: string): Promise<void>;
    };
    /* The accounts the project prefers and turns off, as its private file has them. */
    accountsOf(projectId: string): ProjectAccounts | undefined;
    commands: { run(cwd: string, command: string, capBytes: number): StartedCommand };
    launches: RoutineLaunches;
    output: {
        latest(projectId: string, key: string): { artifactId: string; versionId: string; number: number } | null;
        /* The versions of a project's artifact under this key, by the run that made them. */
        byRun(projectId: string, key: string): Map<string, { artifactId: string; versionId: string; number: number }>;
        deliver(input: { projectId: string; key: string; title: string; requestId: string; provenance: ArtifactProvenance; text: Uint8Array }): Promise<void>;
    };
    machineId: string;
    now(): number;
    timeZone(): string;
    onChanged(projectId: string): void;
    log?: (line: string) => void;
}

/* The outbox target of a routine's runs. Not an opener, though it shares the prefix. */
function routineTarget(projectId: string, routineId: string): string {
    return `routine:${projectId}:${routineId}`;
}

/* Everything an approval covers, so a change to any of it asks again. Title and output key only label the run. */
export function digestOf(routine: Routine): string {
    const what =
        routine.kind === 'agent'
            ? // What was picked opens views to the run, so it asks again too; a routine without picks keeps its digest.
              [
                  'agent',
                  routine.prompt,
                  routine.provider,
                  routine.selection ?? null,
                  routine.mode,
                  routine.perRun,
                  ...(routine.picked === undefined ? [] : [routine.picked])
              ]
            : routine.kind === 'command'
              ? ['command', routine.command, routine.cwd ?? null]
              : routine.kind === 'launch'
                ? ['launch', routine.launchId]
                : ['unknown', routine];
    return createHash('sha256')
        .update(JSON.stringify([...what, routine.schedule, routine.outputKey]))
        .digest('hex')
        .slice(0, 32);
}

/* The key of a routine's approval under `$RUIMTE_HOME/command-approvals`. Not an opener, though it shares the prefix. */
function approvalKey(routineId: string): string {
    return `routine:${routineId}`;
}

function runIdFor(target: string, due: number): string {
    return `run-${createHash('sha256')
        .update(JSON.stringify([target, due]))
        .digest('hex')
        .slice(0, 16)}`;
}

const LIVE: ReadonlySet<RoutineRunState> = new Set(['starting', 'running', 'needs-you', 'limit']);
const RESTARTED = 'The machine restarted during the run';
const STOPPED = 'Stopped by a person';

/* The state of an agent run as its chat says it now; idle before the run's turn ended is still the start. */
function chatState(info: ChatInfo, run: Pick<RoutineRun, 'at' | 'state' | 'turnsBefore'>): { state: RoutineRunState; limitUntil?: number; error?: string } {
    const activity = chatActivity(info);
    if (activity === 'waiting') {
        return { state: 'needs-you' };
    }
    if (activity === 'working' || activity === 'delegating' || activity === 'background') {
        return { state: 'running' };
    }
    if (info.limit !== undefined) {
        return info.resumeAt === undefined
            ? { state: 'failed', error: info.limit.kind === 'usage' ? 'Stopped on a usage limit' : 'The provider was overloaded' }
            : { state: 'limit', limitUntil: info.resumeAt };
    }
    // A run that continues its chat may still find the failure of the run before it, until its own turn opens.
    const failed = info.failure !== undefined && info.failure.at >= run.at;
    if (failed || info.status === 'error' || info.status === 'exited') {
        return { state: 'failed', error: 'The agent stopped with an error' };
    }
    if (info.usage.turns <= (run.turnsBefore ?? 0)) {
        return { state: run.state === 'needs-you' ? 'running' : run.state };
    }
    return { state: 'done' };
}

function formatDue(at: number, timeZone: string): string {
    return new Intl.DateTimeFormat('en-US', {
        timeZone,
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23'
    }).format(at);
}

/* When the day and time an entry was owed for come in `timeZone`, which differs from `due` once the machine moved. */
function dueHere({ due, timeZone: owedIn }: RoutineRunEntry['payload'], timeZone: string): number {
    if (owedIn === undefined || owedIn === timeZone) {
        return due;
    }

    const { year, month, day, hour, minute } = wallTimeOf(due, owedIn);

    return zonedTime(year, month, day, hour, minute, timeZone);
}

/* What a run of an agent routine says: the person's prompt as the message, and Ruimte's brief heard beside it. */
export interface RunMessage {
    prompt: string;
    brief: string;
}

/*
 * Ruimte's instructions to a run of an agent routine: where a result goes when it has one. A routine's
 * result is a version of one artifact, never loose files in the project.
 */
function runBrief(
    routine: AgentRoutine,
    when: string,
    previous: { artifactId: string; versionId: string; number: number } | null,
    kind: RoutineRunKind
): string {
    const lines = [
        `This is a run of the routine "${routine.title}", which Ruimte started ${kind === 'manual' ? 'by hand' : kind === 'caught-up' ? `late, after this machine woke (it was due ${when})` : `at ${when}`}.`,
        `When this run has a result to keep, such as a report, deliver it to Output and never as files in the project: write it to a file outside the project folder, such as a Markdown report in a temporary folder, and publish it with \`artifact_publish key ${routine.outputKey} title ${JSON.stringify(routine.title)} paths [<path>]\`. Every run that publishes adds one version of that artifact. A run with nothing to keep publishes nothing.`,
        PUBLISHED_INLINE_NOTE
    ];
    if (previous !== null) {
        lines.push(
            `The previous run delivered version ${previous.number}. Read it with \`artifact_read ${previous.artifactId} version ${previous.versionId}\` and use it as context, for example to say what changed since.`
        );
    }
    return lines.join('\n');
}

/*
 * Routines on this machine: when each is due, the `routine-run` entry that owes it, what a run starts
 * and what it delivered. A routine runs only as a person on this machine approved it as it stands now,
 * whether or not a client has its project open.
 */
export class Routines {
    private readonly deps: RoutineDeps;
    private readonly log: (line: string) => void;
    // Command and launch runs this daemon started, which end with it. Without a process while the start is written down.
    private readonly live = new Map<string, { process: StartedCommand | null; stopped: boolean }>();

    constructor(deps: RoutineDeps) {
        this.deps = deps;
        this.log = deps.log ?? ((line) => console.error(line));
    }

    /*
     * Once at boot, before the outbox works: owes the next time of every routine that has none, and ends
     * the command runs the last daemon took down with it. An entry the last daemon left due in the past
     * stays, so it runs once now as a run that caught up.
     */
    async start(): Promise<void> {
        for (const run of this.deps.runs.all()) {
            if (!LIVE.has(run.state)) {
                continue;
            }
            if (run.chatId === undefined) {
                await this.deps.runs.put({ ...run, state: 'failed', endedAt: this.deps.now(), error: RESTARTED });
            } else {
                await this.settleAfterRestart(run, run.chatId);
            }
        }
        for (const project of await this.deps.projects()) {
            await this.schedule(project.projectId).catch((e: unknown) => this.log(`Scheduling the routines of ${project.folder} failed: ${errorText(e)}`));
        }
    }

    /*
     * An agent run the last daemon noted as live: its chat says how it ended, since no observer heard it
     * after the restart. One its chat never began, or whose turn nothing takes up again, would stay busy forever.
     */
    private async settleAfterRestart(run: RoutineRun, chatId: string): Promise<void> {
        if (this.deps.agents.starting(chatId)) {
            return;
        }
        const exists = await this.deps.agents.exists(chatId).catch((e: unknown) => {
            this.log(`Opening the chat of routine run ${run.runId} after a restart failed: ${errorText(e)}`);

            return false;
        });
        const info = exists ? this.deps.agents.info(chatId) : undefined;
        const now = info === undefined ? null : chatState(info, run);
        // An idle chat keeps the state the run had, which only holds while something will still open a turn in it.
        const goesOn = info !== undefined && (now?.state === 'limit' || !['settled', 'holding'].includes(chatActivity(info)));

        if (now !== null && LIVE.has(now.state) && goesOn) {
            return;
        }

        const ended = now === null || LIVE.has(now.state) ? { state: 'failed' as const, error: RESTARTED } : now;
        await this.deps.runs.put({ ...run, ...ended, endedAt: this.deps.now() });
    }

    async list(projectId?: string): Promise<RoutineListResult> {
        const projects = (await this.deps.projects()).filter((project) => projectId === undefined || project.projectId === projectId);
        if (projectId !== undefined && projects.length === 0) {
            throw new RoutineError('project-not-found', `No project ${projectId} on this machine`);
        }
        const routines: RoutineEntry[] = [];
        const revs: Record<string, number> = {};
        const accounts: Record<string, ProjectAccounts> = {};
        const since = this.deps.now() - LISTED_RUNS_MS;
        for (const project of projects) {
            let document: RoutinesDocument;
            try {
                document = await this.deps.store.read(project.projectId);
            } catch (e) {
                // One project whose files cannot be read leaves the others listed.
                this.log(`Reading the routines of ${project.folder} failed: ${errorText(e)}`);
                continue;
            }
            revs[project.projectId] = document.rev;
            const rule = this.deps.accountsOf(project.projectId);

            if (rule !== undefined) {
                accounts[project.projectId] = rule;
            }

            for (const stored of document.routines) {
                routines.push(this.entryOf(project.projectId, project.name, document.folder, stored, since));
            }
        }
        return { routines, revs, timeZone: this.deps.timeZone(), accounts };
    }

    async get(projectId: string, routineId: string): Promise<RoutineGetResult> {
        const project = await this.projectOf(projectId);
        const document = await this.deps.store.read(projectId);
        const stored = this.find(document, routineId);
        return { routine: this.entryOf(projectId, project.name, document.folder, stored, 0), rev: document.rev, timeZone: this.deps.timeZone() };
    }

    /* A person's save: what it sets is approved on this machine as it stands, the way a save that sets a terminal's command is. */
    async save(projectId: string, baseRev: number, routine: Routine, shared: boolean, account?: string | null): Promise<{ rev: number; routineId: string }> {
        await this.projectOf(projectId);
        const before = await this.deps.store.read(projectId);
        this.check(routine, before.routines.find((candidate) => candidate.routine.id === routine.id)?.routine);
        const local: Partial<RoutineLocal> = account === undefined ? {} : { account: account ?? undefined };
        const document = await this.deps.store.put(projectId, baseRev, routine, shared, local);
        await this.deps.approvals.approve(document.folder, approvalKey(routine.id), digestOf(routine));
        await this.changed(projectId);
        return { rev: document.rev, routineId: routine.id };
    }

    /*
     * An agent's save, through a tool: never an approval, and never a mode wider than the agent's own.
     * The chat that made it is written down here, so the person who approves it sees where it came from.
     */
    async saveByAgent(
        projectId: string,
        routine: Routine,
        ceiling: RuntimeMode,
        madeBy: RoutineMadeBy,
        shared = false
    ): Promise<{ routine: Routine; rev: number; shared: boolean }> {
        const bounded = routine.kind === 'agent' ? { ...routine, mode: narrowerMode(routine.mode, ceiling) } : routine;
        const before = await this.deps.store.fresh(projectId);
        const existing = before.routines.find((candidate) => candidate.routine.id === routine.id);
        this.check(bounded, existing?.routine);
        const placed = existing?.shared ?? shared;
        const document = await this.deps.store.put(projectId, before.rev, bounded, placed);
        await this.deps.authors.put(projectId, bounded.id, digestOf(bounded), madeBy);
        await this.changed(projectId);
        return { routine: bounded, rev: document.rev, shared: placed };
    }

    async approve(projectId: string, routineId: string, digest: string): Promise<void> {
        const document = await this.deps.store.fresh(projectId);
        const stored = this.find(document, routineId);
        if (digestOf(stored.routine) !== digest) {
            throw new RoutineError('digest-stale', 'This routine changed while you looked at it. Check it again before you approve');
        }
        await this.deps.approvals.approve(document.folder, approvalKey(routineId), digest);
        if (stored.local.declined !== undefined) {
            await this.deps.store.setLocal(projectId, routineId, { declined: undefined });
        }
        await this.changed(projectId);
    }

    /* A person's no to a routine as it stands: it does not run here and leaves the approvals until it changes. */
    async decline(projectId: string, routineId: string, digest: string): Promise<void> {
        await this.deps.store.setLocal(projectId, routineId, { declined: digest });
        await this.changed(projectId);
    }

    async pause(projectId: string, routineId: string): Promise<void> {
        await this.deps.store.setLocal(projectId, routineId, { pausedAt: this.deps.now() });
        await this.changed(projectId);
    }

    /* Owes the next time from now, never the times it was paused through. */
    async resume(projectId: string, routineId: string): Promise<void> {
        await this.deps.store.setLocal(projectId, routineId, { pausedAt: undefined });
        await this.changed(projectId);
    }

    /* Removes the routine and what it is owed; its runs, their chats and its artifact stay. */
    async remove(projectId: string, baseRev: number, routineId: string): Promise<void> {
        await this.deps.store.remove(projectId, baseRev, routineId);
        await this.changed(projectId);
    }

    /* A run now, by a person or an agent; only one approved as it stands, and never beside a run that is still going. */
    async runNow(projectId: string, routineId: string): Promise<RoutineRunNowResult> {
        const project = await this.projectOf(projectId);
        const document = await this.deps.store.toRun(projectId, routineId);
        const stored = this.find(document, routineId);
        if (!this.approved(document.folder, stored)) {
            return { outcome: 'held' };
        }
        if (this.busy(projectId, routineId)) {
            return { outcome: 'busy' };
        }
        const now = this.deps.now();
        const run = await this.begin(project, document.folder, stored, { runId: freshId('run'), kind: 'manual', due: now });

        // What the run starts may refuse although the routine itself could run.
        if (run.state === 'skipped') {
            this.deps.onChanged(projectId);

            return { outcome: run.skipped === 'overlap' ? 'busy' : 'held' };
        }

        return { outcome: 'started', runId: run.runId };
    }

    /*
     * A person's stop of one run that goes on. An agent's run ends here and now, before its chat says anything of it;
     * a command's or launch's run ends once its processes have, so the next run never stands beside them.
     */
    async stop(projectId: string, routineId: string, runId: string): Promise<void> {
        const run = this.deps.runs.get(runId);

        if (run === undefined || run.projectId !== projectId || run.routineId !== routineId) {
            throw new RoutineError('routine-not-found', `This routine has no run ${runId}`);
        }

        if (run.chatId === undefined) {
            const going = this.live.get(runId);

            if (going !== undefined) {
                going.stopped = true;
                await going.process?.stop();
            }

            return;
        }

        // In one chat that runs on, a later run has its turn now.
        if (!LIVE.has(this.liveState(run).state) || this.deps.runs.ofChat(run.chatId)?.runId !== runId) {
            return;
        }

        const { limitUntil: _limitUntil, ...kept } = run;
        await this.deps.runs.put({ ...kept, state: 'failed', stopped: true, error: STOPPED, endedAt: this.deps.now() });

        try {
            await this.deps.agents.stop(run.chatId, STOPPED);
        } finally {
            this.deps.onChanged(projectId);
        }
    }

    /* Every run due in a period, for a day `list` does not reach. */
    async runsIn({ projectId, from, to }: RoutineRunsPayload): Promise<RoutineRun[]> {
        if (to <= from || to - from > ROUTINE_RUNS_PERIOD_MS) {
            throw new RoutineError('routines-invalid', 'A period ends after it starts, and at most 42 days later');
        }

        const projects = (await this.deps.projects()).filter((project) => projectId === undefined || project.projectId === projectId);
        const due = this.deps.runs.all().filter((run) => run.due >= from && run.due < to);
        const found: RoutineRun[] = [];

        for (const project of projects) {
            if (!due.some((run) => run.projectId === project.projectId)) {
                continue;
            }

            let document: RoutinesDocument;

            try {
                document = await this.deps.store.read(project.projectId);
            } catch (e) {
                this.log(`Reading the routines of ${project.folder} failed: ${errorText(e)}`);
                continue;
            }

            for (const { routine } of document.routines) {
                const own = due.filter((run) => run.projectId === project.projectId && run.routineId === routine.id);

                if (own.length > 0) {
                    found.push(...this.shown(own, this.deps.output.byRun(project.projectId, routine.outputKey)));
                }
            }
        }

        return found.sort((left, right) => right.due - left.due);
    }

    /* The handler of a `routine-run` entry: the routine as it stands on disk now decides what happens. */
    async handle(entry: RoutineRunEntry): Promise<void> {
        const { routineId, due } = entry.payload;
        const projects = await this.deps.projects();
        const project = projects.find((candidate) => candidate.projectId === entry.projectId);
        if (project === undefined) {
            return;
        }
        let document: RoutinesDocument;
        try {
            document = await this.deps.store.toRun(entry.projectId, routineId);
        } catch (e) {
            this.log(`Reading the routines of ${project.folder} failed: ${errorText(e)}`);
            const now = this.deps.now();
            const wait = Math.min(Math.max(now - due, REREAD_MIN_MS), REREAD_MAX_MS);
            // Nothing else owes this routine a time: a file that reads as it did before counts as no change.
            await this.deps.outbox.enqueue(entry.projectId, entry.target, { kind: 'routine-run', payload: entry.payload }, now + wait);
            return;
        }
        const stored = document.routines.find((candidate) => candidate.routine.id === routineId);
        if (stored === undefined || stored.local.pausedAt !== undefined) {
            return;
        }
        const runId = runIdFor(entry.target, due);
        // A restart between the run and the removal of its entry handles it again.
        if (this.deps.runs.get(runId) !== undefined) {
            await this.owe(entry.projectId, document.folder, stored, entry.id);
            return;
        }
        const now = this.deps.now();
        const late = now - due > CATCH_UP_AFTER_MS;
        const here = dueHere(entry.payload, this.deps.timeZone());

        if (here > now || !this.hasTime(stored, entry.payload)) {
            await this.owe(entry.projectId, document.folder, stored, entry.id);
            this.deps.onChanged(entry.projectId);
            return;
        }

        const missed = late ? [due, ...dueTimesBetween(stored.routine.schedule, Math.max(due, here), now, this.deps.timeZone(), 20)] : [];
        const kind: RoutineRunKind = late ? 'caught-up' : 'scheduled';
        const skip: RoutineSkip | null = !this.approved(document.folder, stored) ? 'held' : this.busy(entry.projectId, routineId) ? 'overlap' : null;
        if (skip !== null) {
            await this.deps.runs.put({
                runId,
                routineId,
                projectId: entry.projectId,
                kind,
                due,
                at: now,
                ...(missed.length > 0 ? { missed } : {}),
                state: 'skipped',
                skipped: skip
            });
        } else {
            await this.begin(project, document.folder, stored, { runId, kind, due, ...(missed.length > 0 ? { missed } : {}) });
        }
        await this.owe(entry.projectId, document.folder, stored, entry.id);
        this.deps.onChanged(entry.projectId);
    }

    /* Notes what an agent run's chat does now: a wait on a person, its end, a limit. An observer only notes, so ending the CLI of a run that ended is owed to the outbox. */
    async observe(chatId: string, info: ChatInfo): Promise<void> {
        const run = this.deps.runs.ofChat(chatId);
        if (run === undefined || !LIVE.has(run.state)) {
            return;
        }
        const now = chatState(info, run);
        const waited = run.waited === true || now.state === 'needs-you';
        if (now.state === run.state && waited === (run.waited === true) && now.limitUntil === run.limitUntil) {
            return;
        }
        const ended = now.state === 'done' || now.state === 'failed';
        const { limitUntil: _limitUntil, ...kept } = run;
        await this.deps.runs.put({
            ...kept,
            state: now.state,
            ...(waited ? { waited } : {}),
            ...(now.limitUntil === undefined ? {} : { limitUntil: now.limitUntil }),
            ...(ended ? { endedAt: this.deps.now() } : {}),
            ...(now.error === undefined ? {} : { error: now.error })
        });
        // A run's chat is on no canvas, so nobody closes it: its idle CLI would stay for good.
        if (ended) {
            await this.deps.outbox.enqueue(run.projectId, chatId, { kind: 'end-run-process', payload: { runId: run.runId } });
        }
        this.deps.onChanged(run.projectId);
    }

    /* A run whose chat never opened or whose turn could not be resumed, such as on an account that is gone: without this it counts as starting and every later run as an overlap. */
    async startFailed(chatId: string, error: string): Promise<void> {
        const run = this.deps.runs.ofChat(chatId);
        if (run === undefined || !LIVE.has(run.state)) {
            return;
        }
        await this.deps.runs.put({ ...run, state: 'failed', endedAt: this.deps.now(), error });
        this.deps.onChanged(run.projectId);
    }

    /* What a version published from a run's chat records of the routine; nothing for any other chat. */
    provenanceOf(chatId: string): Pick<ArtifactProvenance, 'routineId' | 'runId'> | null {
        const run = this.deps.runs.ofChat(chatId);
        return run === undefined ? null : { routineId: run.routineId, runId: run.runId };
    }

    /* Owes the next time of every routine of a project that runs here, and drops what is owed for one that no longer does. */
    async schedule(projectId: string): Promise<void> {
        const document = await this.deps.store.fresh(projectId);
        const owed = this.deps.outbox.ofKind('routine-run').filter((entry) => entry.projectId === projectId);
        const known = new Set(document.routines.map((stored) => routineTarget(projectId, stored.routine.id)));
        for (const entry of owed) {
            // A routine missing from a broken file may be back once a person repairs it, with the time it is owed.
            if (!known.has(entry.target) && !document.broken) {
                await this.deps.outbox.remove(entry.id);
            }
        }
        for (const stored of document.routines) {
            await this.owe(projectId, document.folder, stored);
        }
    }

    private async changed(projectId: string): Promise<void> {
        await this.schedule(projectId);
        this.deps.onChanged(projectId);
    }

    /* Puts the one entry a routine is owed in place: none while it does not run here, its next time otherwise. `handled` is the entry that runs now, which the worker removes. */
    private async owe(projectId: string, folder: string, stored: StoredRoutine, handled?: string): Promise<void> {
        const target = routineTarget(projectId, stored.routine.id);
        const now = this.deps.now();
        const owed = this.owedOf(target).filter((entry) => entry.id !== handled);
        const next = this.nextOf(folder, stored, now);
        const kept = this.standing(folder, stored, owed, now) ?? owed.find((entry) => entry.payload.due === next);

        for (const entry of owed) {
            if (entry !== kept) {
                await this.deps.outbox.remove(entry.id);
            }
        }

        if (kept === undefined && next !== null) {
            const payload = { routineId: stored.routine.id, due: next, timeZone: this.deps.timeZone() };
            await this.deps.outbox.enqueue(projectId, target, { kind: 'routine-run', payload }, next);
        }
    }

    private owedOf(target: string): RoutineRunEntry[] {
        return this.deps.outbox.ofKind('routine-run').filter((entry) => entry.target === target);
    }

    /*
     * The entry that runs although the schedule no longer names its time as the next: one that came due while the
     * machine was off or asleep, or one owed in another time zone whose time has already passed in this one.
     */
    private standing(folder: string, stored: StoredRoutine, owed: readonly RoutineRunEntry[], now: number): RoutineRunEntry | undefined {
        if (!this.runsHere(folder, stored)) {
            return undefined;
        }

        const timeZone = this.deps.timeZone();
        const next = nextDue(stored.routine.schedule, now, timeZone);

        return owed.find(({ payload }) => {
            const { due } = payload;

            return dueHere(payload, timeZone) <= now && (due <= now || next === null || due < next) && this.hasTime(stored, payload);
        });
    }

    /* Whether the schedule, which may have changed since, still has an owed time, in the zone it was owed in. */
    private hasTime(stored: StoredRoutine, { due, timeZone = this.deps.timeZone() }: RoutineRunEntry['payload']): boolean {
        return nextDue(stored.routine.schedule, due - 1, timeZone) === due;
    }

    /* The next time a person is shown: the one owed from before a move, else the next one of the schedule. */
    private nextShown(projectId: string, folder: string, stored: StoredRoutine, now: number): number | null {
        const standing = this.standing(folder, stored, this.owedOf(routineTarget(projectId, stored.routine.id)), now);

        return standing !== undefined && standing.payload.due > now ? standing.payload.due : this.nextOf(folder, stored, now);
    }

    private nextOf(folder: string, stored: StoredRoutine, now: number): number | null {
        if (!this.runsHere(folder, stored)) {
            return null;
        }
        return nextDue(stored.routine.schedule, now, this.deps.timeZone());
    }

    private runsHere(folder: string, stored: StoredRoutine): boolean {
        return this.approved(folder, stored) && stored.local.pausedAt === undefined;
    }

    private approved(folder: string, stored: StoredRoutine): boolean {
        return this.deps.approvals.has(folder, approvalKey(stored.routine.id), digestOf(stored.routine));
    }

    private busy(projectId: string, routineId: string): boolean {
        const latest = this.deps.runs.of(projectId, routineId).find((run) => run.state !== 'skipped');
        return latest !== undefined && LIVE.has(this.liveState(latest).state);
    }

    private liveState(run: RoutineRun): Pick<RoutineRun, 'state' | 'limitUntil' | 'error'> {
        if (!LIVE.has(run.state)) {
            return run;
        }
        if (run.chatId === undefined) {
            return this.live.has(run.runId) ? run : { state: 'failed', error: RESTARTED };
        }
        const info = this.deps.agents.info(run.chatId);
        if (info === undefined) {
            return this.deps.agents.starting(run.chatId) ? { state: 'starting' } : run;
        }
        // In one chat that runs on, only the newest run is the one the chat is doing now.
        if (this.deps.runs.ofChat(run.chatId)?.runId !== run.runId) {
            return run;
        }
        return chatState(info, run);
    }

    private async begin(
        project: { projectId: string; name: string },
        folder: string,
        stored: StoredRoutine,
        start: { runId: string; kind: RoutineRunKind; due: number; missed?: number[] }
    ): Promise<RoutineRun> {
        const { routine } = stored;
        const base: RoutineRun = { ...start, routineId: routine.id, projectId: project.projectId, at: this.deps.now(), state: 'starting' };
        try {
            if (routine.kind === 'agent') {
                return await this.beginAgent(project.projectId, folder, stored, routine, base);
            }
            if (routine.kind === 'command') {
                const cwd = resolve(folder, routine.cwd ?? '.');
                if (isAbsolute(routine.cwd ?? '.') || !isWithin(folder, cwd)) {
                    throw new RoutineError('routines-invalid', 'The folder of this command is outside the project');
                }
                return await this.beginCommand(base, routine.title, routine.outputKey, () => this.deps.commands.run(cwd, routine.command, OUTPUT_CAP_BYTES));
            }
            if (routine.kind === 'launch') {
                const { launches } = this.deps;
                if (!(await launches.approved(project.projectId, routine.launchId))) {
                    const run: RoutineRun = { ...base, state: 'skipped', skipped: 'held' };
                    await this.deps.runs.put(run);
                    return run;
                }
                const started = await launches.run(project.projectId, routine.launchId);
                if (started.outcome !== 'started') {
                    const run: RoutineRun = { ...base, state: 'skipped', skipped: started.outcome === 'busy' ? 'overlap' : 'held' };
                    await this.deps.runs.put(run);
                    return run;
                }
                return await this.beginCommand(base, routine.title, routine.outputKey, () => started);
            }
            throw new RoutineError('routines-invalid', 'This machine does not know what this routine runs');
        } catch (e) {
            const run: RoutineRun = { ...base, state: 'failed', endedAt: this.deps.now(), error: errorText(e) };
            await this.deps.runs.put(run);
            return run;
        }
    }

    private async beginAgent(projectId: string, folder: string, stored: StoredRoutine, routine: AgentRoutine, base: RoutineRun): Promise<RoutineRun> {
        const previous = this.deps.output.latest(projectId, routine.outputKey);
        const message: RunMessage = { prompt: routine.prompt, brief: runBrief(routine, formatDue(base.due, this.deps.timeZone()), previous, base.kind) };
        if (routine.perRun === 'continue') {
            const last = this.deps.runs.of(projectId, routine.id).find((run) => run.chatId !== undefined);
            if (
                last?.chatId !== undefined &&
                (await this.deps.agents.exists(last.chatId)) &&
                this.deps.agents.adapt(last.chatId, routine, stored.local.account)
            ) {
                const run: RoutineRun = { ...base, chatId: last.chatId, state: 'running', turnsBefore: this.deps.agents.info(last.chatId)?.usage.turns ?? 0 };
                await this.deps.runs.put(run);
                if (!(await this.deps.agents.continueIn(last.chatId, message, routine))) {
                    const skipped: RoutineRun = { ...base, state: 'skipped', skipped: 'overlap' };
                    await this.deps.runs.put(skipped);
                    return skipped;
                }
                return run;
            }
        }
        const chatId = freshId('chat');
        const run: RoutineRun = { ...base, chatId };
        // On disk before the start is owed, so the chat that opens finds the run it belongs to.
        await this.deps.runs.put(run);
        await this.deps.agents.start({
            projectId,
            folder,
            chatId,
            routine,
            ...(stored.local.account === undefined ? {} : { account: stored.local.account }),
            ...message
        });
        return run;
    }

    private async beginCommand(base: RoutineRun, title: string, outputKey: string, start: () => StartedCommand): Promise<RoutineRun> {
        const run: RoutineRun = { ...base, state: 'running' };
        const going: { process: StartedCommand | null; stopped: boolean } = { process: null, stopped: false };
        // Before the write, during which the run is already listed and would count as one a restart took down.
        this.live.set(run.runId, going);
        await this.deps.runs.put(run);

        const ended = async (): Promise<CommandResult> => {
            going.process = start();

            // Asked while the start was still being written down.
            if (going.stopped) {
                await going.process.stop();
            }

            return going.process.ended;
        };

        void ended()
            .then(async (result) => {
                // What a person asks from here on comes after it ended by itself.
                const { stopped } = going;
                await this.deps.output
                    .deliver({
                        projectId: run.projectId,
                        key: outputKey,
                        title,
                        requestId: run.runId,
                        provenance: { maker: 'routine', machineId: this.deps.machineId, routineId: run.routineId, runId: run.runId },
                        text: result.output
                    })
                    .catch((e: unknown) => this.log(`Delivering the output of a routine run failed: ${errorText(e)}`));
                await this.deps.runs.put({
                    ...run,
                    exitCode: result.exitCode,
                    endedAt: this.deps.now(),
                    ...(stopped
                        ? { state: 'failed', stopped: true, error: STOPPED }
                        : result.exitCode === 0
                          ? { state: 'done' }
                          : { state: 'failed', error: `Exited with code ${result.exitCode}` })
                });
            })
            .catch(async (e: unknown) => {
                await this.deps.runs.put({ ...run, state: 'failed', endedAt: this.deps.now(), error: errorText(e) });
            })
            .catch((e: unknown) => this.log(`Writing down the end of a routine run failed: ${errorText(e)}`))
            .finally(() => {
                this.live.delete(run.runId);
                this.deps.onChanged(run.projectId);
            });
        return run;
    }

    private entryOf(projectId: string, projectName: string, folder: string, stored: StoredRoutine, since: number): RoutineEntry {
        const { routine, shared, local } = stored;
        const digest = digestOf(routine);
        const approved = this.approved(folder, stored);
        const madeBy = approved ? undefined : this.deps.authors.of(projectId, routine.id, digest);
        const listed = this.deps.runs
            .of(projectId, routine.id)
            .filter((run) => run.at >= since || LIVE.has(run.state))
            .slice(0, ROUTINE_LIMITS.runsListed);
        const runs = this.shown(listed, this.deps.output.byRun(projectId, routine.outputKey));
        const latest = this.deps.output.latest(projectId, routine.outputKey);
        return {
            routine,
            projectId,
            projectName,
            shared,
            local,
            digest,
            approved,
            ...(approved || isDeclined({ local, digest }) ? {} : { held: madeBy === undefined ? ('outside' as const) : ('agent' as const) }),
            ...(madeBy === undefined ? {} : { madeBy }),
            next: this.nextShown(projectId, folder, stored, this.deps.now()),
            runs,
            ...(latest === null ? {} : { artifactId: latest.artifactId })
        };
    }

    /* Runs as a client gets them: with what their chats do now and the version each delivered. */
    private shown(runs: readonly RoutineRun[], versions: ReturnType<RoutineDeps['output']['byRun']>): RoutineRun[] {
        return runs.map((run) => {
            const version = versions.get(run.runId);

            return {
                ...run,
                ...this.liveState(run),
                ...(version === undefined ? {} : { artifactId: version.artifactId, versionId: version.versionId, versionNumber: version.number })
            };
        });
    }

    /* `before` is the routine as it is kept, whose one time may have passed since. */
    private check(routine: Routine, before: Routine | undefined): void {
        if (routine.kind === 'command' && routine.cwd !== undefined && isAbsolute(routine.cwd)) {
            throw new RoutineError('routines-invalid', 'The folder of a command is relative to the project');
        }

        const { schedule } = routine;

        if (schedule.kind !== 'once') {
            return;
        }

        const kept = before?.schedule.kind === 'once' && before.schedule.date === schedule.date && before.schedule.time === schedule.time;
        const now = this.deps.now();
        const timeZone = this.deps.timeZone();

        if (!kept && isPastOnce(schedule, now, timeZone)) {
            throw new RoutineError(
                'routines-invalid',
                `${schedule.date} ${schedule.time} has passed: it is now ${formatDue(now, timeZone)} on this machine (${timeZone}). Pick a later time.`
            );
        }
    }

    private find(document: RoutinesDocument, routineId: string): StoredRoutine {
        const stored = document.routines.find((candidate) => candidate.routine.id === routineId);
        if (stored === undefined) {
            throw new RoutineError('routine-not-found', `This project has no routine ${routineId}`);
        }
        return stored;
    }

    private async projectOf(projectId: string): Promise<{ projectId: string; name: string; folder: string }> {
        const project = (await this.deps.projects()).find((candidate) => candidate.projectId === projectId);
        if (project === undefined) {
            throw new RoutineError('project-not-found', `No project ${projectId} on this machine`);
        }
        return project;
    }
}
