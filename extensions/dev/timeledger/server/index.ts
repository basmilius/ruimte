import { defineAgentTool, defineNodeContext, defineServer, inProject, log, onEvent, schedule, serverEvents, storage, unwrap } from '@ruimte/extension/server';
import type { LedgerEvents, LedgerRow, LedgerTotals, LedgerWeek, SummarySettings } from '../shared/api';
import { addDays, dayOf, isDay, mondayOf } from '../shared/days';
import { clockOf, DAY_MINUTES } from '../shared/hours';
import { ProjectBranches } from './branches';
import { keyOf, Ledger, minutesOf, type Entry } from './ledger';
import { LedgerStore } from './store';
import { DEFAULT_SUMMARY, isSummarySettings, lastDue, LATEST, summaryFrom } from './summary';
import { agentId, Tracker } from './tracker';

interface StoredSummary extends SummarySettings {
    /** The due moment that is done with: sent, empty or too late. */
    done: number;
}

const events = serverEvents<LedgerEvents>();
const branches = new ProjectBranches();
const ledger = new Ledger();
const store = new LedgerStore(ledger);
const tracker = new Tracker(ledger, (project, node) => branches.of(project, node));

/** The last word on each agent, so an answer from before a newer event changes nothing. */
const latest = new Map<string, symbol>();

const settle = () => tracker.settle(Date.now());

async function startAgent(project: string, node: string): Promise<void> {
    const word = Symbol();

    latest.set(agentId(project, node), word);
    await branches.refresh(project, settle);

    if (latest.get(agentId(project, node)) === word) {
        tracker.start(project, node, Date.now());
        events.emit('ledger.changed');
    }
}

function stopAgent(project: string, node: string): void {
    latest.set(agentId(project, node), Symbol());
    tracker.stop(project, node, Date.now());
    events.emit('ledger.changed');
}

function forgetAgent(project: string, node: string): void {
    latest.delete(agentId(project, node));
    terminals.delete(agentId(project, node));
    tracker.stop(project, node, Date.now());
}

/** An agent at work before this process started told its status to nobody. A chat can still be asked, a terminal cannot. */
async function findWorkingChats(project: string): Promise<void> {
    const before = new Map(latest);
    const chats = await inProject({ id: project }).chats.list();

    if (!chats.ok) {
        log.error(`Could not look for working chats: ${chats.error.message}`);

        return;
    }

    for (const chat of chats.value) {
        const id = agentId(project, chat.id);

        if (chat.status === 'running' && latest.get(id) === before.get(id)) {
            await startAgent(project, chat.id);
        }
    }
}

/** The working agents that turned out to be no chat, which need no second question. */
const terminals = new Set<string>();

/** A chat says `running` as well while only a command it left behind runs, such as a dev server, and nobody works then. */
async function lookAtChats(): Promise<void> {
    await Promise.all(
        tracker.agents.map(async ({ project, node }) => {
            if (terminals.has(agentId(project, node))) {
                return;
            }

            const state = await inProject({ id: project }).chats.inspect({ id: node });

            if (state.ok) {
                tracker.report(project, node, state.value.working || state.value.subagents > 0, Date.now());
            } else if (state.error.code === 'not-found') {
                terminals.add(agentId(project, node));
            }
        })
    );
}

const names = new Map<string, string>();

async function loadNames(): Promise<void> {
    const stored = unwrap(await storage.machine.get<Record<string, string>>('projects')) ?? {};

    for (const [id, name] of Object.entries(stored)) {
        if (!names.has(id)) {
            names.set(id, name);
        }
    }
}

async function rememberName(project: string, name: string): Promise<void> {
    names.set(project, name);
    await loadNames();
    unwrap(await storage.machine.set('projects', Object.fromEntries(names)));
}

function rowOf(entry: Entry, running: ReadonlySet<string>): LedgerRow {
    return {
        project: entry.project,
        projectName: names.get(entry.project) ?? entry.project,
        branch: entry.branch,
        day: entry.day,
        counted: minutesOf({ ...entry, adjusted: 0 }),
        minutes: minutesOf(entry),
        corrected: entry.adjusted !== 0,
        running: running.has(keyOf(entry, entry.day))
    };
}

/** A visit of a few seconds makes no row, unless the person put a time there or work goes on. */
function rowsOf(entries: readonly Entry[]): LedgerRow[] {
    const today = dayOf(Date.now());
    const running = new Set(tracker.places().map((place) => keyOf(place, today)));

    return entries
        .map((entry) => rowOf(entry, running))
        .filter((row) => row.minutes > 0 || row.corrected || row.running)
        .sort((a, b) => a.day.localeCompare(b.day) || a.projectName.localeCompare(b.projectName) || (a.branch ?? '').localeCompare(b.branch ?? ''));
}

function sumOf(entries: readonly Entry[]): number {
    return entries.reduce((sum, entry) => sum + minutesOf(entry), 0);
}

async function readSummary(): Promise<StoredSummary> {
    return unwrap(await storage.machine.get<StoredSummary>('summary')) ?? { ...DEFAULT_SUMMARY, done: 0 };
}

const RETRY_AFTER = 10 * 60_000;

let lastTry = 0;

async function sendSummary(now: number): Promise<void> {
    const summary = await readSummary();
    const due = lastDue(summary, now);

    if (!summary.enabled || due <= summary.done || now - lastTry < RETRY_AFTER) {
        return;
    }

    lastTry = now;

    if (now - due > LATEST || (await announce(summaryFrom(due)))) {
        // Read again, since the person may have changed the settings while it went out.
        unwrap(await storage.machine.set('summary', { ...(await readSummary()), done: due }));
    }
}

/** False when no notification went out and a later try may do better. */
async function announce(from: string): Promise<boolean> {
    const perProject = new Map<string, number>();

    for (const entry of ledger.week(from)) {
        perProject.set(entry.project, (perProject.get(entry.project) ?? 0) + minutesOf(entry));
    }

    const projects = [...perProject].filter(([, minutes]) => minutes > 0).sort(([, a], [, b]) => b - a);
    const total = projects.reduce((sum, [, minutes]) => sum + minutes, 0);

    if (total === 0) {
        return true;
    }

    const body = projects.map(([id, minutes]) => `${names.get(id) ?? id} ${clockOf(minutes)}`).join(', ');

    // A notification belongs to a project and opens a view of it, so the busiest project that has one carries the summary.
    for (const [id] of projects) {
        const { notifications, views } = inProject({ id });
        const listed = await views.list();
        const view = listed.ok ? listed.value.find(({ kind }) => kind !== 'separator' && kind !== 'subheader') : undefined;

        if (view === undefined) {
            continue;
        }

        const sent = await notifications.send({ title: { t: 'summary.title', values: { total: clockOf(total) } }, body, opens: { id: view.id } });

        if (sent.ok) {
            return true;
        }

        log.error(`The weekly summary did not go out: ${sent.error.message}`);
    }

    return false;
}

let looking = false;

schedule({
    id: 'count',
    every: '30s',
    run: async () => {
        settle();

        if (looking) {
            return;
        }

        looking = true;

        try {
            await lookAtChats();

            if (ledger.changed) {
                await store.save();
                events.emit('ledger.changed');
            }

            await Promise.all([store.load(), loadNames()]);
            await sendSummary(Date.now());
        } catch (e) {
            log.error('The hours could not be written, so the next round tries again', e);
        } finally {
            looking = false;
        }
    }
});

function inBackground(work: Promise<void>): void {
    work.catch((e: unknown) => log.error('Something went wrong while counting', e));
}

onEvent('project.opened', ({ project }) => {
    inBackground(rememberName(project.id, project.name));
    inBackground(findWorkingChats(project.id));
});

onEvent('agent.status', ({ project, node, status }) => {
    if (status === 'running') {
        inBackground(startAgent(project.id, node.id));
    } else {
        stopAgent(project.id, node.id);
    }
});

onEvent('node.removed', ({ project, node }) => forgetAgent(project.id, node.id));
onEvent('view.removed', ({ project, view }) => forgetAgent(project.id, view.id));

onEvent('git.changed', ({ project, paths }) => {
    // Another branch comes as a change of git's own state, which names no paths.
    if (paths === null && tracker.agents.some((agent) => agent.project === project.id)) {
        inBackground(branches.refresh(project.id, settle));
    }
});

async function upToDate(): Promise<void> {
    settle();
    await Promise.all([store.load(), loadNames()]);
}

defineNodeContext('total', () => [
    { text: 'Shows how long agents worked on this project. The tool dev.timeledger/hours lists those hours per branch and day.' }
]);

defineAgentTool<{ week?: string }>({
    id: 'hours',
    description: 'Lists how long agents worked on this project in a week, one line per day and branch: day, branch, hours:minutes',
    parameters: {
        type: 'object',
        properties: {
            week: {
                type: 'string',
                description: 'Any day of the week, as YYYY-MM-DD. This week without it.'
            }
        }
    },
    run: async ({ week }, { project }) => {
        if (week !== undefined && !isDay(week)) {
            return 'Give week as a day, such as 2026-12-21.';
        }

        await upToDate();

        const from = mondayOf(week ?? dayOf(Date.now()));
        const rows = rowsOf(ledger.week(from).filter((entry) => entry.project === project.id));

        if (rows.length === 0) {
            return `No hours in the week of ${from}.`;
        }

        return rows.map((row) => `${row.day}\t${row.branch ?? '(no branch)'}\t${clockOf(row.minutes)}`).join('\n');
    }
});

const api = defineServer({
    /** The week that holds `day`, or this week. */
    async week(day: string | null): Promise<LedgerWeek> {
        if (day !== null && !isDay(day)) {
            throw new Error('That is not a day');
        }

        await upToDate();

        const today = dayOf(Date.now());
        const from = mondayOf(day ?? today);

        return { from, today, rows: rowsOf(ledger.week(from)) };
    },
    async totals(project: string): Promise<LedgerTotals> {
        await upToDate();

        const today = dayOf(Date.now());
        const monday = mondayOf(today);
        const entries = ledger.entries.filter((entry) => entry.project === project);

        return {
            all: sumOf(entries),
            week: sumOf(entries.filter((entry) => entry.day >= monday && entry.day < addDays(monday, 7))),
            today: sumOf(entries.filter((entry) => entry.day === today)),
            running: tracker.places().some((place) => place.project === project)
        };
    },
    /** Null as `minutes` goes back to what was counted. */
    async correct(entry: { project: string; branch: string | null; day: string }, minutes: number | null): Promise<void> {
        if (minutes !== null && !(Number.isInteger(minutes) && minutes >= 0 && minutes <= DAY_MINUTES)) {
            throw new Error('A day has 24 hours');
        }

        await upToDate();

        const { project, branch, day } = entry;

        if (!ledger.entries.some((each) => keyOf(each, each.day) === keyOf({ project, branch }, day))) {
            throw new Error('That entry is not in the ledger');
        }

        ledger.correct({ project, branch }, day, minutes);
        events.emit('ledger.changed');
        await store.save();
    },
    async summary(): Promise<SummarySettings> {
        const { enabled, weekday, time } = await readSummary();

        return { enabled, weekday, time };
    },
    async saveSummary({ enabled, weekday, time }: SummarySettings): Promise<void> {
        const settings = { enabled, weekday, time };

        if (!isSummarySettings(settings)) {
            throw new Error('Give the time as hours and minutes, such as 17:00');
        }

        // The moment that already went by this week is not one the person asked for.
        unwrap(await storage.machine.set('summary', { ...settings, done: lastDue(settings, Date.now()) }));
    }
});

export type Api = typeof api;
export default api;
