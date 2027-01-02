import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { ExtensionError, inProject, log, machine, onEvent, unwrap, type NodeRef, type ProjectRef } from '@ruimte/extension/server';
import { COMMAND_KEY, DEFAULT_COMMAND, DEFAULT_NAME_FLAG, NAME_FLAG_KEY } from '../shared/test-command';
import { benchOf, change, reportProblems } from './benches';
import { commandFor } from './command';
import { parseReport } from './report';
import { failuresOf, mergeResults } from './results';
import type { Bench, FinishedRun, PendingRun, ProjectAt, Scope, TestResult } from './types';

const MAX_TAIL = 3000;

const starting = new Map<string, Promise<void>>();

function folderOf(project: ProjectRef): string {
    return join(machine.dataFolder, 'runs', encodeURIComponent(project.id));
}

function reportOf(project: ProjectRef, run: PendingRun): string {
    return join(folderOf(project), `${run.id}.xml`);
}

function lastOf(run: PendingRun, outcome: FinishedRun['outcome'], exitCode: number | null, tail = ''): FinishedRun {
    const finishedAt = Date.now();

    return { scope: run.scope, finishedAt, durationMs: finishedAt - run.startedAt, outcome, exitCode, tail };
}

async function read(project: ProjectRef, bench: Bench, run: PendingRun, exitCode: number | null): Promise<void> {
    const path = reportOf(project, run);
    const reported = existsSync(path) ? parseReport(readFileSync(path, 'utf8'), run.folder) : null;
    const { git, terminals } = inProject(project);
    const head = await git.log({ limit: 1 });
    const commit = head.ok ? (head.value.commits[0]?.hash ?? null) : null;
    const isBroken = reported === null || (exitCode !== 0 && failuresOf(reported).length === 0);
    const results: readonly TestResult[] =
        reported === null || reported.length === 0 ? bench.results : mergeResults(bench.results, reported, run.scope, commit);
    const printed = isBroken && bench.terminal !== null ? await terminals.read(bench.terminal) : null;
    const tail = printed?.ok ? printed.value.trim().slice(-MAX_TAIL) : '';
    const next = await change(project, { results, running: null, last: lastOf(run, isBroken ? 'broken' : 'done', exitCode, tail) });

    await reportProblems(project, next, bench.results);
}

async function finish(project: ProjectRef, terminal: NodeRef, exitCode: number | null): Promise<void> {
    // A command can end before the run that opened its terminal is written down.
    await starting.get(project.id);

    const bench = await benchOf(project);

    if (bench.running === null || bench.terminal?.id !== terminal.id) {
        return;
    }

    if (exitCode === null) {
        // Cut short, by Stop or by the person closing the terminal.
        await change(project, { running: null, last: lastOf(bench.running, 'stopped', null) });
    } else {
        await read(project, bench, bench.running, exitCode);
    }
}

onEvent('terminal.exited', ({ project, terminal, exitCode }) => {
    finish(project, terminal, exitCode).catch((error: unknown) => log.error('A finished run could not be read', error));
});

/** Takes up a run that ended while no server part was there to hear it, as far as its report tells. */
export async function resume(project: ProjectRef, bench: Bench): Promise<void> {
    if (bench.running !== null && existsSync(reportOf(project, bench.running))) {
        await read(project, bench, bench.running, 0);
    }
}

async function openFor(project: ProjectRef, last: NodeRef | null, command: string): Promise<NodeRef> {
    const { terminals } = inProject(project);

    if (last !== null) {
        // One the person closed already is as good as closed.
        await terminals.close(last);
    }

    return unwrap(await terminals.open({ title: 'Testbench', command }));
}

async function begin(project: ProjectAt, scope: Scope): Promise<void> {
    const bench = await benchOf(project);

    if (bench.running !== null) {
        throw new ExtensionError('conflict', { t: 'error.running' });
    }

    const { projectSettings } = inProject(project);
    const template = unwrap(await projectSettings.get<string>(COMMAND_KEY)) ?? DEFAULT_COMMAND;
    const nameFlag = unwrap(await projectSettings.get<string>(NAME_FLAG_KEY)) ?? DEFAULT_NAME_FLAG;
    const run: PendingRun = { id: crypto.randomUUID(), folder: project.folder, scope, startedAt: Date.now() };
    const command = commandFor(template, nameFlag, scope, reportOf(project, run));

    rmSync(folderOf(project), { recursive: true, force: true });
    mkdirSync(folderOf(project), { recursive: true });

    await change(project, { running: run, terminal: await openFor(project, bench.terminal, command) });
}

export async function start(project: ProjectAt, scope: Scope): Promise<void> {
    if (starting.has(project.id)) {
        throw new ExtensionError('conflict', { t: 'error.running' });
    }

    const beginning = begin(project, scope);

    // Whoever waits for the start only wants it over; why it failed goes to whoever asked for the run.
    starting.set(
        project.id,
        beginning.catch(() => undefined)
    );

    try {
        await beginning;
    } finally {
        starting.delete(project.id);
    }
}

/** Ends the command, and `terminal.exited` settles the run. */
export async function stop(project: ProjectRef): Promise<void> {
    const { running, terminal } = await benchOf(project);

    if (running === null) {
        return;
    }

    const stopped = terminal === null ? null : await inProject(project).terminals.stop(terminal);

    // It ended while no server part was there to hear it, so no event comes.
    if (!stopped?.ok || !stopped.value) {
        await change(project, { running: null, last: lastOf(running, 'stopped', null) });
    }
}
