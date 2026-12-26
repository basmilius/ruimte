import { join } from 'node:path';
import { CodedError, SYSTEM_WATCH, type DirectoryWatcher, type Settled, type WatchSeams } from '@adecore/agents';
import { Serializer } from '@adecore/utils/async';
import {
    PROJECT_DIR,
    readRoutineEntries,
    ROUTINE_LIMITS,
    ROUTINES_VERSION,
    RoutinesPrivateFileSchema,
    RoutinesSharedFileSchema,
    type AgentKind,
    type Routine,
    type RoutineFileEntry,
    type RoutineLocal,
    type RoutinesPrivateFile,
    type RoutinesSharedFile
} from '@ruimte/contracts';
import {
    PROJECT_FILE,
    rawOf,
    readSides,
    readTextOf,
    inPersonalOrder,
    restOf,
    serializeJson as serialize,
    sidePathsIn,
    versionedParser,
    takeMovedFiles,
    watchOutsideEdits,
    writeGitignoreIfMissing,
    writeJsonDocument,
    closeLoaded,
    type JsonDocumentRead,
    type TwoSidedFile
} from '../projects/project-files.ts';

const ROUTINES_FILE = 'routines.json';

type RoutineErrorCode =
    | 'project-not-found'
    | 'routine-not-found'
    | 'routines-invalid'
    | 'rev-conflict'
    | 'routine-held'
    | 'routine-busy'
    | 'too-many-routines'
    | 'digest-stale';

export class RoutineError extends CodedError<RoutineErrorCode> {}

/* A routine as this machine reads it: which file it lives in and what this person keeps of it. */
export interface StoredRoutine {
    routine: Routine;
    shared: boolean;
    local: RoutineLocal;
}

export interface RoutinesDocument {
    folder: string;
    rev: number;
    routines: StoredRoutine[];
}

/* `broken` when a file does not parse, as after a merge: `routines` then has what was read before, or lacks what was never read. */
export interface FreshRoutines extends RoutinesDocument {
    broken: boolean;
}

interface LoadedRoutines {
    folder: string;
    rev: number;
    // The exact text last read or written, so the watcher tells our own write from someone else's.
    sharedText: string;
    privateText: string;
    shared: RoutineFileEntry[];
    // The top level of each file past what this release reads, written back as it was.
    sharedRest: Record<string, unknown>;
    own: RoutineFileEntry[];
    privateRest: Record<string, unknown>;
    order: string[];
    local: Record<string, RoutineLocal>;
    watchers: DirectoryWatcher[];
    settle: Settled | null;
}

const SHARED_KEYS = ['version', 'routines'];

const PRIVATE_KEYS = ['version', 'rev', 'order', 'routines', 'local'];

const ROUTINE_SIDES: TwoSidedFile<RoutinesSharedFile, RoutinesPrivateFile> = {
    file: ROUTINES_FILE,
    noun: 'routine file',
    version: ROUTINES_VERSION,
    parseShared: versionedParser<RoutinesSharedFile>(RoutinesSharedFileSchema, ROUTINES_VERSION),
    parsePrivate: versionedParser<RoutinesPrivateFile>(RoutinesPrivateFileSchema, ROUTINES_VERSION),
    refusal: (message) => new RoutineError('routines-invalid', message)
};

function routinesOf(entries: readonly RoutineFileEntry[]): Routine[] {
    return entries.flatMap((entry) => ('routine' in entry ? [entry.routine] : []));
}

function providerOf(routine: Routine): AgentKind | null {
    return routine.kind === 'agent' ? routine.provider : null;
}

function withoutEmpty(local: Record<string, RoutineLocal>): Record<string, RoutineLocal> {
    return Object.fromEntries(Object.entries(local).filter(([, value]) => Object.values(value).some((field) => field !== undefined)));
}

/*
 * The routines of every project on this machine, open or not: `.ruimte/routines.json`, which a team
 * commits, and `.ruimte/private/routines.json`, which holds the rev, the order over both files, this
 * person's own routines and what each keeps on this machine (account, pause, a refusal). Every write
 * goes against the rev it read. Whether a routine may run here is in neither file: an agent with a
 * shell can write both, so the approval lives under `$RUIMTE_HOME`.
 */
export class RoutineStore {
    private readonly folderOf: (projectId: string) => string | null;
    private readonly seams: WatchSeams;
    private readonly loaded = new Map<string, LoadedRoutines>();
    private readonly writes = new Serializer();
    /* Hears a change of a project's routines that came from outside this store: a pull, a hand edit, an agent with a shell. */
    onOutsideChange: ((projectId: string) => void) | null = null;

    constructor(options: { folderOf(projectId: string): string | null; seams?: WatchSeams }) {
        this.folderOf = options.folderOf;
        this.seams = options.seams ?? SYSTEM_WATCH;
    }

    read(projectId: string): Promise<RoutinesDocument> {
        return this.writes.run(async () => documentOf(await this.load(projectId)));
    }

    /* The files as they stand on disk now, taking in a write the watcher did not report yet. */
    fresh(projectId: string): Promise<FreshRoutines> {
        return this.writes.run(async () => {
            const state = await this.load(projectId);
            const { unreadable } = await this.takeOutsideEdits(projectId, state);
            return { ...documentOf(state), broken: unreadable.shared || unreadable.own };
        });
    }

    /*
     * The files for a run of one routine. Refused while a file that says what it runs, or whether it is paused here, does
     * not parse, since what was read before a merge is no longer what the project asks for.
     */
    toRun(projectId: string, routineId: string): Promise<RoutinesDocument> {
        return this.writes.run(async () => {
            const state = await this.load(projectId);
            const { unreadable } = await this.takeOutsideEdits(projectId, state);
            const has = (side: readonly RoutineFileEntry[]): boolean => routinesOf(side).some((routine) => routine.id === routineId);
            // The shared one runs when both files hold the id, so only a routine that is in the private file alone does without the shared file.
            refuseUnreadable(unreadable.own || (unreadable.shared && (has(state.shared) || !has(state.own))));
            return documentOf(state);
        });
    }

    /* Adds or replaces one routine in the file `shared` names, taking it out of the other. */
    put(projectId: string, baseRev: number, routine: Routine, shared: boolean, local?: Partial<RoutineLocal>): Promise<RoutinesDocument> {
        return this.writes.run(async () => {
            const state = await this.writable(projectId, baseRev);
            const sharedRoutines = routinesOf(state.shared).filter((candidate) => candidate.id !== routine.id);
            const own = routinesOf(state.own).filter((candidate) => candidate.id !== routine.id);
            if (sharedRoutines.length + own.length >= ROUTINE_LIMITS.perProject) {
                throw new RoutineError('too-many-routines', `A project keeps at most ${ROUTINE_LIMITS.perProject} routines`);
            }
            const order = state.order.includes(routine.id) ? state.order : [...state.order, routine.id];
            const before = ordered(state).find((candidate) => candidate.id === routine.id);
            const kept: RoutineLocal = { ...state.local[routine.id] };
            // An account belongs to one CLI, so one kept for the CLI the routine had would fail every run of the new one.
            if (before !== undefined && providerOf(before) !== providerOf(routine)) {
                delete kept.account;
            }
            await this.write(state, {
                shared: shared ? [...sharedRoutines, routine] : sharedRoutines,
                own: shared ? own : [...own, routine],
                order,
                local: { ...state.local, [routine.id]: { ...kept, ...local } }
            });
            return documentOf(state);
        });
    }

    /*
     * Changes only what this person keeps of a routine, in the private file; never against a rev, since nothing a teammate
     * wrote is touched. So it goes through while a merge left the shared file broken, or a pause could not stop a routine then.
     */
    setLocal(projectId: string, routineId: string, patch: Partial<RoutineLocal>): Promise<RoutinesDocument> {
        return this.writes.run(async () => {
            const state = await this.load(projectId);
            refuseUnreadable((await this.takeOutsideEdits(projectId, state)).unreadable.own);
            if (!ordered(state).some((routine) => routine.id === routineId)) {
                throw new RoutineError('routine-not-found', `This project has no routine ${routineId}`);
            }
            const merged = { ...state.local[routineId], ...patch };
            await this.writePrivate(state, { own: routinesOf(state.own), order: state.order, local: { ...state.local, [routineId]: merged } });
            return documentOf(state);
        });
    }

    remove(projectId: string, baseRev: number, routineId: string): Promise<RoutinesDocument> {
        return this.writes.run(async () => {
            const state = await this.writable(projectId, baseRev);
            const { [routineId]: _gone, ...local } = state.local;
            await this.write(state, {
                shared: routinesOf(state.shared).filter((routine) => routine.id !== routineId),
                own: routinesOf(state.own).filter((routine) => routine.id !== routineId),
                order: state.order.filter((id) => id !== routineId),
                local
            });
            return documentOf(state);
        });
    }

    /* Stops watching a project the machine no longer knows; the next read loads it again. */
    forget(projectId: string): void {
        closeLoaded(this.loaded, projectId);
    }

    closeAll(): void {
        for (const projectId of [...this.loaded.keys()]) {
            this.forget(projectId);
        }
    }

    private async writable(projectId: string, baseRev: number): Promise<LoadedRoutines> {
        const state = await this.load(projectId);
        if (baseRev !== state.rev) {
            throw new RoutineError('rev-conflict', `The routines are at rev ${state.rev}, the save was based on ${baseRev}`);
        }
        const { taken, unreadable } = await this.takeOutsideEdits(projectId, state);
        refuseUnreadable(unreadable.shared || unreadable.own);
        if (taken) {
            throw new RoutineError('rev-conflict', `The routines changed on disk; they are now at rev ${state.rev}`);
        }
        return state;
    }

    private async write(
        state: LoadedRoutines,
        next: { shared: Routine[]; own: Routine[]; order: string[]; local: Record<string, RoutineLocal> }
    ): Promise<void> {
        const sharedFile = { version: ROUTINES_VERSION, ...state.sharedRest, routines: [...next.shared, ...rawOf(state.shared)] };
        const writeShared = async (): Promise<void> => {
            const text = serialize(sharedFile);
            // A project that never shared a routine gets no file for git to see.
            if (text === state.sharedText || (state.sharedText === '' && sharedFile.routines.length === 0)) {
                return;
            }
            state.sharedText = await writeJsonDocument(sidePathsIn(state.folder, ROUTINES_FILE).shared, sharedFile, serialize);
            state.shared = readRoutineEntries(sharedFile.routines);
        };
        const wasShared = new Set(routinesOf(state.shared).map((routine) => routine.id));
        // A routine that changes file is written where it goes before it leaves the other, so a write that fails in between loses nothing.
        if (next.own.some((routine) => wasShared.has(routine.id))) {
            await this.writePrivate(state, next);
            await writeShared();
        } else {
            await writeShared();
            await this.writePrivate(state, next);
        }
    }

    private async writePrivate(state: LoadedRoutines, next: { own: Routine[]; order: string[]; local: Record<string, RoutineLocal> }): Promise<void> {
        const local = withoutEmpty(next.local);
        const file = {
            version: ROUTINES_VERSION,
            ...state.privateRest,
            rev: state.rev + 1,
            order: next.order,
            routines: [...next.own, ...rawOf(state.own)],
            local
        };
        await writeGitignoreIfMissing(join(state.folder, PROJECT_DIR, PROJECT_FILE));
        state.privateText = await writeJsonDocument(sidePathsIn(state.folder, ROUTINES_FILE).own, file, serialize);
        state.rev = file.rev;
        state.own = readRoutineEntries(file.routines);
        state.order = file.order;
        state.local = local;
    }

    private async load(projectId: string): Promise<LoadedRoutines> {
        const known = this.loaded.get(projectId);
        if (known) {
            return known;
        }
        const folder = this.folderOf(projectId);
        if (folder === null) {
            throw new RoutineError('project-not-found', `No project ${projectId} on this machine`);
        }
        const state: LoadedRoutines = {
            folder,
            rev: 0,
            sharedText: '',
            privateText: '',
            shared: [],
            sharedRest: {},
            own: [],
            privateRest: {},
            order: [],
            local: {},
            watchers: [],
            settle: null
        };
        const [shared, own] = await readSides(folder, ROUTINE_SIDES, { setAside: 'unless-conflicted' });
        takeShared(state, shared);
        takePrivate(state, own);
        this.loaded.set(projectId, state);
        this.watch(projectId, state);
        return state;
    }

    /* Takes in a write the watcher has not reported yet, and says which side does not parse, whatever the other one held. */
    private async takeOutsideEdits(projectId: string, state: LoadedRoutines): Promise<{ taken: boolean; unreadable: { shared: boolean; own: boolean } }> {
        const [shared, own] = await readSides(state.folder, ROUTINE_SIDES, { setAside: false });
        const taken = takeMovedFiles(state, shared, own, takeShared, takePrivate);
        if (taken) {
            this.onOutsideChange?.(projectId);
        }
        return { taken, unreadable: { shared: readTextOf(shared) === null, own: readTextOf(own) === null } };
    }

    private watch(projectId: string, state: LoadedRoutines): void {
        const { settle, watchers } = watchOutsideEdits({
            seams: this.seams,
            writes: this.writes,
            folder: state.folder,
            file: ROUTINES_FILE,
            what: 'routines',
            current: () => this.loaded.get(projectId) === state,
            take: () => this.takeOutsideEdits(projectId, state)
        });
        state.settle = settle;
        state.watchers = watchers;
    }
}

/* A write over a file that a merge left broken would lose what came in. Never a `rev-conflict`, which tells a person to try again at once. */
function refuseUnreadable(unreadable: boolean): void {
    if (unreadable) {
        throw new RoutineError('routines-invalid', 'The routines.json of this project cannot be read, as after a merge conflict. Repair it, then try again.');
    }
}

function documentOf(state: LoadedRoutines): RoutinesDocument {
    const sharedIds = new Set(routinesOf(state.shared).map((routine) => routine.id));
    return {
        folder: state.folder,
        rev: state.rev,
        routines: ordered(state).map((routine) => ({ routine, shared: sharedIds.has(routine.id), local: state.local[routine.id] ?? {} }))
    };
}

function takeShared(state: LoadedRoutines, read: JsonDocumentRead<RoutinesSharedFile>): void {
    if (read.kind !== 'ok') {
        if (read.kind === 'missing') {
            state.sharedText = '';
            state.shared = [];
            state.sharedRest = {};
        }
        return;
    }
    state.sharedText = read.text;
    state.shared = readRoutineEntries(read.document.routines);
    state.sharedRest = restOf(read.document, SHARED_KEYS);
}

function takePrivate(state: LoadedRoutines, read: JsonDocumentRead<RoutinesPrivateFile>): void {
    if (read.kind !== 'ok') {
        if (read.kind === 'missing') {
            state.privateText = '';
            state.own = [];
            state.order = [];
            state.local = {};
            state.privateRest = {};
        }
        return;
    }
    state.privateText = read.text;
    state.rev = read.document.rev;
    state.own = readRoutineEntries(read.document.routines ?? []);
    state.order = read.document.order ?? [];
    state.local = read.document.local ?? {};
    state.privateRest = restOf(read.document, PRIVATE_KEYS);
}

/* A shared routine wins an id both files hold. */
function ordered(state: LoadedRoutines): Routine[] {
    return inPersonalOrder([...routinesOf(state.shared), ...routinesOf(state.own)], state.order);
}
