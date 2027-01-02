import {
    isPathBelow,
    launchCwdOf,
    type FromMachine,
    type GitRepo,
    type LaunchConfigEntry,
    type LaunchesDocument,
    type LaunchSourceRef,
    type LaunchStatus,
    type SourcedLaunch
} from '@ruimte/contracts';

/*
 * What a launch looks like from here. A launch a person stopped, or a service that ended cleanly on
 * its own, is at rest again; only an exit that went wrong stays red until the next start.
 */
export type LaunchPhase = 'idle' | 'held' | 'starting' | 'running' | 'stopping' | 'passed' | 'failed';

export interface LaunchView {
    launch: LaunchConfigEntry;
    phase: LaunchPhase;
    /* A process of it runs, or is being stopped. */
    live: boolean;
    /* Its own status; a group has none and reads its members'. */
    status: LaunchStatus | null;
    port: number | null;
    /* The worktree of a run apart from the one in the project folder, on a machine that runs a launch in several places. */
    worktree?: string;
}

export const EMPTY_DOCUMENT: LaunchesDocument = { rev: 0, launches: [], approved: [] };

/* What a machine sent as this client shows it: an extension's launch of a kind a later machine knows reads as a task. */
export function documentRead(document: FromMachine<LaunchesDocument>): LaunchesDocument {
    const { sourced, ...rest } = document;

    if (sourced === undefined) {
        return rest;
    }

    return { ...rest, sourced: sourced.map((launch) => ({ ...launch, kind: launch.kind === 'service' ? 'service' : 'task' })) };
}

/*
 * Every launch a person can start: those of the project's files, then what an extension lists. An extension's launch is
 * in no file, so the editor and a save go by `document.launches` alone and never by this list.
 */
export function shownLaunches(document: LaunchesDocument): LaunchConfigEntry[] {
    const listed = (document.sourced ?? []).map(listedEntry);

    return listed.length === 0 ? document.launches : [...document.launches, ...listed];
}

/* A launch of a source in the shape every row and the output panel draw a launch from. */
function listedEntry({ source: _source, ...launch }: SourcedLaunch): LaunchConfigEntry {
    return { ...launch, shared: false };
}

/* The extension source that lists a launch, as a person reads it; null for a launch of the project's own files. */
export function launchSourceOf(document: LaunchesDocument | null, launchId: string): LaunchSourceRef | null {
    return document?.sourced?.find((launch) => launch.id === launchId)?.source ?? null;
}

function endedPhase(status: LaunchStatus): LaunchPhase {
    if (status.stopped) {
        return 'idle';
    }
    if (status.kind === 'task') {
        return status.exitCode === 0 ? 'passed' : 'failed';
    }
    return status.exitCode === 0 ? 'idle' : 'failed';
}

function singleView(launch: LaunchConfigEntry, status: LaunchStatus | undefined, approved: boolean): LaunchView {
    if (status !== undefined && status.state !== 'exited') {
        return { launch, phase: status.state, live: true, status, port: status.port };
    }
    if (!approved) {
        return { launch, phase: 'held', live: false, status: status ?? null, port: null };
    }
    if (status === undefined) {
        return { launch, phase: 'idle', live: false, status: null, port: null };
    }
    return { launch, phase: endedPhase(status), live: false, status, port: null };
}

/* A group runs while one of its members does; a failed member makes it red once none runs. */
function groupView(launch: LaunchConfigEntry, members: readonly LaunchView[], approved: boolean): LaunchView {
    const live = members.filter((member) => member.live);
    if (live.length > 0) {
        const phase = live.some((member) => member.phase === 'starting')
            ? 'starting'
            : live.some((member) => member.phase === 'stopping')
              ? 'stopping'
              : 'running';
        return { launch, phase, live: true, status: null, port: null };
    }
    if (!approved) {
        return { launch, phase: 'held', live: false, status: null, port: null };
    }
    const failed = members.some((member) => member.phase === 'failed');
    return { launch, phase: failed ? 'failed' : 'idle', live: false, status: null, port: null };
}

function memberViews(views: ReadonlyMap<string, LaunchView>, group: LaunchConfigEntry): LaunchView[] {
    return (group.launches ?? []).flatMap((id) => views.get(id) ?? []);
}

export function launchViews(document: LaunchesDocument, statuses: Readonly<Record<string, LaunchStatus>>): Map<string, LaunchView> {
    const approved = new Set(document.approved);
    const views = new Map<string, LaunchView>();
    const launches = shownLaunches(document);
    for (const launch of launches) {
        if (launch.kind !== 'group') {
            views.set(launch.id, singleView(launch, statuses[launch.id], approved.has(launch.id)));
        }
    }
    for (const launch of launches) {
        if (launch.kind === 'group') {
            views.set(launch.id, groupView(launch, memberViews(views, launch), approved.has(launch.id)));
        }
    }
    return views;
}

/* What tells the run of a launch in one worktree from its runs elsewhere. */
export function worktreeRunKey(launchId: string, worktree: string): string {
    return `${launchId}@${worktree}`;
}

/* Every run in a worktree, in the order of the launches; one of a launch that is gone has no name to show. */
export function worktreeRunViews(document: LaunchesDocument, runs: Readonly<Record<string, LaunchStatus>>): Map<string, LaunchView> {
    const views = new Map<string, LaunchView>();

    for (const launch of document.launches) {
        for (const [key, status] of Object.entries(runs)) {
            if (status.launchId === launch.id && status.worktree !== undefined) {
                views.set(key, { ...singleView(launch, status, true), worktree: status.worktree });
            }
        }
    }

    return views;
}

/* The launch the chip shows: the one this client chose, else the first of the menu. */
export function chosenLaunch(document: LaunchesDocument, chosenId: string | undefined): LaunchConfigEntry | null {
    const launches = shownLaunches(document);

    return launches.find((launch) => launch.id === chosenId) ?? launches[0] ?? null;
}

interface SourceSection {
    source: LaunchSourceRef;
    launches: LaunchConfigEntry[];
}

/* What extensions list, per source in the order the machine gave them, each under the name of its source. */
export function sourceSections(document: LaunchesDocument): SourceSection[] {
    const sections: SourceSection[] = [];

    for (const listed of document.sourced ?? []) {
        const { source } = listed;
        const section = sections.find((each) => each.source.extension === source.extension && each.source.id === source.id);

        if (section === undefined) {
            sections.push({ source, launches: [listedEntry(listed)] });
        } else {
            section.launches.push(listedEntry(listed));
        }
    }

    return sections;
}

/*
 * Failing outranks what is busy; green, and then nothing, count least. A launch nobody approved yet
 * counts as nothing: the approval only matters once a person starts it.
 */
const PHASE_RANK: Record<LaunchPhase, number> = { failed: 4, starting: 3, stopping: 3, running: 2, passed: 1, held: 0, idle: 0 };

/*
 * The state of the whole project in one view: the launch in the worst phase, so the chip shows what
 * needs a look. A group counts through its members, and the first launch wins a tie.
 */
export function headlineOf(views: ReadonlyMap<string, LaunchView>): LaunchView | null {
    let headline: LaunchView | null = null;
    for (const view of views.values()) {
        if (view.launch.kind !== 'group' && (headline === null || PHASE_RANK[view.phase] > PHASE_RANK[headline.phase])) {
            headline = view;
        }
    }
    return headline;
}

/*
 * What runs beside the launch on the chip, or ended badly: the `+1`. A group counts through its
 * members, so a launch is never counted twice.
 */
export function othersOf(views: ReadonlyMap<string, LaunchView>, chosen: LaunchConfigEntry | null, worktree?: string): { count: number; failed: boolean } {
    const away = new Set([chosen?.id, ...(chosen?.launches ?? [])]);
    let count = 0;
    let failed = false;
    for (const view of views.values()) {
        if (view.launch.kind === 'group' || (view.worktree === worktree && away.has(view.launch.id))) {
            continue;
        }
        if (view.live) {
            count += 1;
        } else if (view.phase === 'failed') {
            count += 1;
            failed = true;
        }
    }
    return { count, failed };
}

interface LaunchSection {
    /* The checkout the launches run in, by the name it declares or else its folder; null for the ones in the project folder itself, which go first. */
    label: string | null;
    launches: LaunchConfigEntry[];
}

/* A path without the separators after it, though a root such as `/` or `C:\` keeps its own. */
function trimSlashes(path: string): string {
    const trimmed = path.replace(/[\\/]+$/, '');
    return trimmed === '' || /^[a-zA-Z]:$/.test(trimmed) ? path : trimmed;
}

/*
 * The menu's launches, grouped by the checkout they run in, the way the git panel groups a folder of
 * repositories. A group and a launch in the project folder itself come first under no heading; a
 * folder with one checkout has no headings at all.
 */
export function launchSections(launches: readonly LaunchConfigEntry[], folder: string, repos: readonly GitRepo[]): LaunchSection[] {
    const root = trimSlashes(folder);
    const inner = repos.filter((repo) => trimSlashes(repo.path) !== root).sort((one, other) => other.path.length - one.path.length);
    const loose: LaunchConfigEntry[] = [];
    const byRepo = new Map<string, LaunchConfigEntry[]>();
    for (const launch of launches) {
        const at = launch.kind === 'group' ? root : launchCwdOf(root, launch);
        const repo = inner.find((candidate) => at === trimSlashes(candidate.path) || isPathBelow(candidate.path, at));
        if (repo === undefined) {
            loose.push(launch);
        } else {
            byRepo.set(repo.path, [...(byRepo.get(repo.path) ?? []), launch]);
        }
    }
    const sections: LaunchSection[] = [];
    if (loose.length > 0) {
        sections.push({ label: null, launches: loose });
    }
    for (const repo of repos) {
        const found = byRepo.get(repo.path);
        if (found !== undefined) {
            sections.push({ label: repo.name ?? repo.label, launches: found });
        }
    }
    if (sections.length === 1) {
        return [{ label: null, launches: sections[0]!.launches }];
    }
    return sections;
}

/* An address as a person reads it in a row: the host and port, without the scheme. */
export function shortAddress(url: string): string {
    return url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/\/$/, '');
}

/*
 * The launch whose terminal the panel shows for the one chosen. A group has no session of its own,
 * so it shows a member: one that runs, else one that failed, else the first that ran at all.
 */
export function outputOf(views: ReadonlyMap<string, LaunchView>, launch: LaunchConfigEntry): LaunchView | null {
    if (launch.kind !== 'group') {
        return views.get(launch.id) ?? null;
    }
    const members = memberViews(views, launch);
    return (
        members.find((member) => member.live) ??
        members.find((member) => member.phase === 'failed') ??
        members.find((member) => member.status !== null) ??
        members[0] ??
        null
    );
}
