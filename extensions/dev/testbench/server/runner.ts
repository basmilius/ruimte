import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { inProject, log, machine, onDispose, unwrap, type NodeRef } from '@ruimte/extension/server';
import { COMMAND_KEY, DEFAULT_COMMAND, DEFAULT_NAME_FLAG, NAME_FLAG_KEY } from '../shared/test-command';
import { benchOf, change, reportProblems } from './benches';
import { commandFor, quote, scriptFor, type RunPaths } from './command';
import { parseReport, withoutColors } from './report';
import { failuresOf, mergeResults } from './results';
import type { PendingRun, ProjectAt, Scope, TestResult } from './types';

const LOOK_EVERY_MS = 400;
const MAX_TAIL = 3000;
const INTERRUPT = '\u0003';

const watches = new Map<string, ReturnType<typeof setInterval>>();
const starting = new Set<string>();

function folderOf(project: ProjectAt): string {
    return join(machine.dataFolder, 'runs', encodeURIComponent(project.id));
}

function pathsOf(project: ProjectAt, run: string): RunPaths {
    const folder = join(folderOf(project), run);

    return {
        script: join(folder, 'run.sh'),
        report: join(folder, 'report.xml'),
        output: join(folder, 'output.txt'),
        exit: join(folder, 'exit')
    };
}

function readIfThere(path: string): string {
    return existsSync(path) ? readFileSync(path, 'utf8') : '';
}

function unwatch(project: ProjectAt): void {
    clearInterval(watches.get(project.id));
    watches.delete(project.id);
}

async function finish(project: ProjectAt, run: PendingRun, paths: RunPaths): Promise<void> {
    const exitCode = Number(readFileSync(paths.exit, 'utf8').trim());
    const reported = parseReport(readIfThere(paths.report), project.folder);
    const head = await inProject(project).git.log({ limit: 1 });
    const before = await benchOf(project);

    if (before.running?.id !== run.id) {
        return;
    }

    const commit = head.ok ? (head.value[0]?.hash ?? null) : null;
    const isBroken = reported === null || (exitCode !== 0 && failuresOf(reported).length === 0);
    const results: readonly TestResult[] =
        reported === null || reported.length === 0 ? before.results : mergeResults(before.results, reported, run.scope, commit);
    const finishedAt = Date.now();

    const bench = await change(project, {
        results,
        running: null,
        last: {
            scope: run.scope,
            finishedAt,
            durationMs: finishedAt - run.startedAt,
            outcome: isBroken ? 'broken' : 'done',
            exitCode,
            tail: isBroken ? withoutColors(readIfThere(paths.output)).trim().slice(-MAX_TAIL) : ''
        }
    });

    await reportProblems(project, bench, before.results);
}

/** Waits for the end of a run, also one that outlived the server part that started it. */
export function follow(project: ProjectAt, run: PendingRun): void {
    if (watches.has(project.id)) {
        return;
    }

    const paths = pathsOf(project, run.id);

    const look = () => {
        if (!existsSync(paths.exit)) {
            return;
        }

        unwatch(project);
        finish(project, run, paths).catch((error: unknown) => log.error('A finished run could not be read', error));
    };

    watches.set(project.id, setInterval(look, LOOK_EVERY_MS));
}

async function typeInto(project: ProjectAt, known: NodeRef | null, text: string): Promise<NodeRef> {
    const { terminals } = inProject(project);

    if (known !== null && (await terminals.write(known, text)).ok) {
        return known;
    }

    const opened = unwrap(await terminals.open({ title: 'Testbench' }));

    unwrap(await terminals.write(opened, text));

    return opened;
}

async function begin(project: ProjectAt, scope: Scope): Promise<void> {
    const bench = await benchOf(project);

    if (bench.running !== null) {
        throw new Error('error.running');
    }

    const { projectSettings } = inProject(project);
    const template = unwrap(await projectSettings.get<string>(COMMAND_KEY)) ?? DEFAULT_COMMAND;
    const nameFlag = unwrap(await projectSettings.get<string>(NAME_FLAG_KEY)) ?? DEFAULT_NAME_FLAG;
    const run: PendingRun = { id: crypto.randomUUID(), scope, startedAt: Date.now() };
    const paths = pathsOf(project, run.id);
    const command = commandFor(template, nameFlag, scope, paths.report);

    rmSync(folderOf(project), { recursive: true, force: true });
    mkdirSync(join(folderOf(project), run.id), { recursive: true });
    writeFileSync(paths.script, scriptFor(project.folder, command, paths));

    const terminal = await typeInto(project, bench.terminal, `sh ${quote(paths.script)}\n`);

    await change(project, { running: run, terminal });
    follow(project, run);
}

export async function start(project: ProjectAt, scope: Scope): Promise<void> {
    if (machine.platform === 'win32') {
        throw new Error('error.windows');
    }

    if (starting.has(project.id)) {
        throw new Error('error.running');
    }

    starting.add(project.id);

    try {
        await begin(project, scope);
    } finally {
        starting.delete(project.id);
    }
}

/** Presses Ctrl-C in the terminal, so its shell stays for the next run. */
export async function stop(project: ProjectAt): Promise<void> {
    const { running, terminal } = await benchOf(project);

    if (running === null) {
        return;
    }

    unwatch(project);

    if (terminal !== null) {
        const interrupted = await inProject(project).terminals.write(terminal, INTERRUPT);

        if (!interrupted.ok) {
            log.info(`The terminal of the run is gone: ${interrupted.error.message}`);
        }
    }

    const finishedAt = Date.now();

    await change(project, {
        running: null,
        last: { scope: running.scope, finishedAt, durationMs: finishedAt - running.startedAt, outcome: 'stopped', exitCode: null, tail: '' }
    });
}

onDispose(() => {
    for (const watch of watches.values()) {
        clearInterval(watch);
    }
});
