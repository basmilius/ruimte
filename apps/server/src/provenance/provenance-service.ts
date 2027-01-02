import { randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { CodedError } from '@adecore/agents';
import type { AgentEvent } from '@adecore/agents/host';
import { splitLines } from '@adecore/merge';
import { KeyedSerializer } from '@adecore/utils/async';
import { hasErrorCode } from '@adecore/utils/errors';
import { isWithin } from '@adecore/utils/path';
import {
    PROVENANCE_LIMITS,
    type AgentKind,
    type ChatToolItem,
    type ChatTurnItem,
    type ProvenanceFile,
    type ProvenanceReadResult,
    type ProvenanceReviewState,
    type ProvenanceRun
} from '@ruimte/contracts';
import { ClientSinks } from '../client-sinks.ts';
import { realOfNearest, realOrSelf } from '../disk/real-path.ts';
import { errorText } from '../error-text.ts';
import { repositoryRoot } from '../git/run.ts';
import { mapLimited } from '../map-limited.ts';
import type { SessionSink } from '../wire.ts';
import { filesBetweenCommits, linesAtHead, linesInTree, MAX_TEXT_BYTES, pathInRepository } from './file-versions.ts';
import { hashLines, sameLines } from './line-hash.ts';
import { ProvenanceStore } from './provenance-store.ts';
import {
    boundedBefore,
    chatsOfRuns,
    dropCommitted,
    lineCount,
    locatedHunks,
    mapRuns,
    uncoveredRanges,
    writtenHunks,
    type FileRecord,
    type WriteSignature
} from './runs.ts';
import { toolWrites, type ToolWrite } from './tool-writes.ts';

class ProvenanceError extends CodedError<'forbidden'> {}

/*
 * The file a path leads to, spelled from the folder the project was opened as; null when it is outside that folder. An
 * agent may report the real path of a project opened through a symlink, and a symlink in the project may lead out of it.
 */
async function pathInProject(folder: string, path: string): Promise<string | null> {
    const [realFolder, real] = await Promise.all([realOrSelf(folder), realOfNearest(path)]);

    return isWithin(realFolder, real) ? join(folder, relative(realFolder, real)) : null;
}

/* Runs older than this are dropped; whoever wrote the lines is in the history of the checkout by then. */
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_RUNS_PER_FILE = 500;
const MAX_FILES_PER_PROJECT = 300;
/* The sweep that checks every record of a project for files that are gone runs at most this often, unless the project holds too many. */
const SWEEP_INTERVAL_MS = 60 * 60 * 1000;
/* How many files one question reads at once, since each asks git a few times. */
const PARALLEL_FILES = 4;
/* How many tool calls and turns are remembered as done, so an item that is sent again records nothing twice. */
const REMEMBERED = 2000;

/* What the daemon knows of a chat that the events do not carry. */
export interface ProvenanceChat {
    provider: AgentKind;
    cwd: string;
    /* The tree of the chat's folder at the start of the turn; absent outside a repository. */
    checkpointOf(turnId: string): string | undefined;
    /* HEAD when the turn started and when it settled; absent when the host did not read it or there was no commit. */
    headsOf(turnId: string): { before?: string; after?: string } | undefined;
    /* The place of the turn in its chat, from 1. */
    turnNumberOf(turnId: string): number | null;
    /* What the person wrote to open the turn; null for a turn the daemon opened itself. */
    promptOf(turnId: string): string | null;
}

/* A chat with uncommitted lines in a file, with the turn that wrote there last. */
export interface FileWriter {
    chatId: string;
    turnId: string;
    turn?: number;
    prompt: string;
    at: number;
    /* False when the CLI reported none of its writes to the file, so that it wrote there is a guess. */
    reported: boolean;
}

interface ProvenanceOptions {
    home: string;
    /* The project a chat belongs to and the folder it is in; null for a chat no project places. */
    locate(chatId: string): { projectId: string; folder: string } | null;
    folderOf(projectId: string): string | null;
    /* The projects this machine has open. */
    projectIds(): string[];
    chat(chatId: string): ProvenanceChat | null;
    /* The clients that have the project open, which is who hears a change. */
    holders(projectId: string): string[];
    now?: () => number;
    /* The repository a folder is in; git's answer by default. */
    repositoryOf?: (directory: string) => Promise<string | null>;
}

interface Job {
    projectId: string;
    path: string;
    chatId: string;
    turnId: string;
    chat: ProvenanceChat;
    via: ProvenanceRun['via'];
    signature: WriteSignature;
}

function remember(seen: Set<string>, key: string): boolean {
    if (seen.has(key)) {
        return false;
    }
    seen.add(key);
    if (seen.size > REMEMBERED) {
        seen.delete(seen.values().next().value!);
    }
    return true;
}

function isGone(e: unknown): boolean {
    return hasErrorCode(e, 'ENOENT', 'ENOTDIR');
}

function writersIn(runs: readonly ProvenanceRun[]): FileWriter[] {
    return chatsOfRuns(runs).map(({ chatId, turnId, turn, via }) => {
        const latest = runs.filter((run) => run.chatId === chatId && run.turnId === turnId).reduce((left, right) => (right.at > left.at ? right : left));

        return { chatId, turnId, ...(turn === undefined ? {} : { turn }), prompt: latest.promptExcerpt, at: latest.at, reported: via === 'tool' };
    });
}

/* Null for a file that has no lines to note: gone, too large or binary. One that cannot be read right now throws, since its record must stay. */
async function readLines(path: string): Promise<{ lines: string[]; mtime: number } | null> {
    try {
        const info = await stat(path);
        if (!info.isFile() || info.size > MAX_TEXT_BYTES) {
            return null;
        }
        const text = await readFile(path, 'utf8');
        return text.includes('\0') ? null : { lines: splitLines(text), mtime: info.mtimeMs };
    } catch (e) {
        if (isGone(e)) {
            return null;
        }
        throw e;
    }
}

/*
 * Who wrote which lines of a file. An observer of the chats: it only notes, in the daemon's own
 * folder, and never acts on what it sees. A write the CLI reports is found again in the file on
 * disk, and a turn that changed files only its checkpoint shows (a shell command, a formatter)
 * is noted when the turn settles, with `via: 'checkpoint'`.
 */
export class ProvenanceService {
    private readonly store: ProvenanceStore;
    private readonly options: ProvenanceOptions;
    private readonly now: () => number;
    private readonly repositoryOf: (directory: string) => Promise<string | null>;
    private readonly sinks = new ClientSinks();
    private readonly writes = new KeyedSerializer();
    private readonly arrivals = new KeyedSerializer();
    private readonly pending = new Set<Promise<unknown>>();
    private readonly seenTools = new Set<string>();
    private readonly seenTurns = new Set<string>();
    private readonly settledTurns = new Set<string>();
    /* The files a running turn wrote, which get their last, not live, event when it ends. */
    private readonly touched = new Map<string, { projectId: string; chatId: string; turnId: string; paths: Set<string> }>();
    private readonly lastSweep = new Map<string, number>();

    constructor(options: ProvenanceOptions) {
        this.options = options;
        this.store = new ProvenanceStore(options.home);
        this.now = options.now ?? Date.now;
        this.repositoryOf = options.repositoryOf ?? repositoryRoot;
    }

    subscribe(clientId: string, sink: SessionSink): () => void {
        return this.sinks.subscribe(clientId, sink);
    }

    /* For `chats.observe()`. */
    consume(event: AgentEvent): void {
        if (event.event !== 'chat.event' || event.payload.event.type !== 'item') {
            return;
        }
        const { chatId } = event.payload;
        const item = event.payload.event.item;
        if (item.kind === 'tool') {
            this.toolItem(chatId, item);
        } else if (item.kind === 'turn') {
            this.arrive(chatId, () => this.turnItem(chatId, item));
        }
    }

    /* Resolves once everything the events asked for is on disk. */
    async idle(): Promise<void> {
        while (this.pending.size > 0) {
            await Promise.allSettled([...this.pending]);
        }
    }

    /* The runs of a file, mapped onto the text on disk now. */
    async read(projectId: string, path: string): Promise<ProvenanceReadResult> {
        this.require(projectId, path);
        return this.queue(projectId, path, async () => {
            const current = await readLines(path);
            if (current === null) {
                await this.store.remove(projectId, path);
                return { mtime: 0, lines: 0, runs: [] };
            }
            const stored = await this.store.read(projectId, path);
            if (stored === null) {
                return { mtime: current.mtime, lines: current.lines.length, runs: [] };
            }
            const hashes = hashLines(current.lines);
            const runs = await this.refreshed(stored, hashes, path, await this.repositoryOf(dirname(path)));
            if (!sameLines(stored.lineHashes, hashes) || runs.length !== stored.runs.length || JSON.stringify(runs) !== JSON.stringify(stored.runs)) {
                await this.persist(projectId, { version: 1, path, lineHashes: hashes, mtime: current.mtime, runs });
            }
            return { mtime: current.mtime, lines: current.lines.length, runs };
        });
    }

    /* The chats that still have lines in each of these files. A file without one, or that cannot be read right now, is left out. */
    async files(projectId: string, paths: readonly string[]): Promise<ProvenanceFile[]> {
        for (const path of paths) {
            this.require(projectId, path);
        }

        const recorded = await this.store.recorded(projectId, [...new Set(paths)]);
        const files = await mapLimited(recorded, PARALLEL_FILES, async (path) => {
            try {
                return { path, chats: chatsOfRuns((await this.read(projectId, path)).runs) };
            } catch (e) {
                this.fail(`who wrote ${path}`, e);

                return { path, chats: [] };
            }
        });

        return files.filter((file) => file.chats.length > 0);
    }

    /*
     * The chats with uncommitted lines in these files of a checkout, whichever project they are of. Null when no project
     * folder holds any of the checkout, as for a worktree, whose files have no records.
     */
    async writersOf(root: string, files: readonly string[]): Promise<Map<string, FileWriter[]> | null> {
        const writers = new Map<string, FileWriter[]>();
        const real = await realOrSelf(root);
        let covered = false;

        for (const projectId of this.options.projectIds()) {
            const folder = this.options.folderOf(projectId);
            const realFolder = folder === null ? null : await realOrSelf(folder);

            if (folder === null || realFolder === null || (!isWithin(realFolder, real) && !isWithin(real, realFolder))) {
                continue;
            }

            covered = true;

            const inside = new Map(
                files.filter((file) => isWithin(realFolder, join(real, file))).map((file) => [join(folder, relative(realFolder, join(real, file))), file])
            );

            await mapLimited(await this.store.recorded(projectId, [...inside.keys()]), PARALLEL_FILES, async (path) => {
                const file = inside.get(path)!;
                const { runs } = await this.read(projectId, path);

                writers.set(file, [...(writers.get(file) ?? []), ...writersIn(runs)]);
            });
        }

        return covered ? writers : null;
    }

    /* Sets what a person decided about runs; a run cut in pieces takes the state in every piece. */
    async review(projectId: string, path: string, runIds: readonly string[], state: ProvenanceReviewState): Promise<number> {
        this.require(projectId, path);
        return this.queue(projectId, path, async () => {
            const stored = await this.store.read(projectId, path);
            if (stored === null) {
                return 0;
            }
            const wanted = new Set(runIds);
            let updated = 0;
            const runs = stored.runs.map((run) => {
                if (!wanted.has(run.id) || run.review === state) {
                    return run;
                }
                updated++;
                return { ...run, review: state };
            });
            const changed = runs.find((run) => wanted.has(run.id));
            if (updated > 0 && changed !== undefined) {
                await this.store.write(projectId, { ...stored, runs });
                this.announce(projectId, path, changed.chatId, changed.turnId, false);
            }
            return updated;
        });
    }

    /* Drops every record of a project that left the registry, once the writes that were in flight are done. */
    async forget(projectId: string): Promise<void> {
        await this.idle();
        this.lastSweep.delete(projectId);
        await this.store.removeProject(projectId);
    }

    /* Every file request stops at the project's folder, so a client cannot read the records of a path it could not read. */
    private require(projectId: string, path: string): void {
        const folder = this.options.folderOf(projectId);
        if (folder === null || !isWithin(folder, path)) {
            throw new ProvenanceError('forbidden', `${path} is not in project ${projectId}`);
        }
    }

    private queue<T>(projectId: string, path: string, work: () => Promise<T>): Promise<T> {
        return this.track(this.writes.run(`${projectId}\0${path}`, work));
    }

    private track<T>(work: Promise<T>): Promise<T> {
        const tracked = work.catch(() => undefined);
        this.pending.add(tracked);
        void tracked.then(() => this.pending.delete(tracked));
        return work;
    }

    private fail(what: string, e: unknown): void {
        console.error(`Noting ${what} failed:`, errorText(e));
    }

    private announce(projectId: string, path: string, chatId: string, turnId: string, live: boolean): void {
        for (const clientId of this.options.holders(projectId)) {
            this.sinks.to(clientId, { event: 'provenance.changed', payload: { projectId, path, chatId, turnId, live } });
        }
    }

    private toolItem(chatId: string, item: ChatToolItem): void {
        if (item.turnId === null || (item.state !== 'running' && item.state !== 'done')) {
            return;
        }
        const place = this.options.locate(chatId);
        const chat = place === null ? null : this.options.chat(chatId);
        if (place === null || chat === null) {
            return;
        }
        const { turnId } = item;
        const reported = toolWrites(item, chat.cwd);
        if (reported.length === 0) {
            return;
        }
        this.arrive(chatId, async () => {
            const writes: ToolWrite[] = [];
            for (const write of reported) {
                const path = await pathInProject(place.folder, write.path);
                if (path !== null) {
                    writes.push({ ...write, path });
                }
            }
            this.noteWrites(chatId, item, turnId, place, chat, writes);
        });
    }

    /* Runs what the events of one chat ask for in the order they came, since finding where a write landed takes a moment. */
    private arrive(chatId: string, work: () => void | Promise<void>): void {
        void this.track(this.arrivals.run(chatId, async () => work())).catch((e: unknown) => this.fail(`what chat ${chatId} did`, e));
    }

    private noteWrites(
        chatId: string,
        item: ChatToolItem,
        turnId: string,
        place: { projectId: string },
        chat: ProvenanceChat,
        writes: readonly ToolWrite[]
    ): void {
        if (writes.length === 0 || !remember(this.seenTools, `${chatId}\0${item.toolUseId}\0${item.state}`)) {
            return;
        }
        const turn = this.touched.get(`${chatId}\0${turnId}`) ?? { projectId: place.projectId, chatId, turnId, paths: new Set<string>() };
        this.touched.set(`${chatId}\0${turnId}`, turn);
        for (const write of writes) {
            turn.paths.add(write.path);
            if (item.state === 'running') {
                this.announce(place.projectId, write.path, chatId, turnId, true);
                continue;
            }
            const job: Job = { projectId: place.projectId, path: write.path, chatId, turnId, chat, via: 'tool', signature: write.signature };
            void this.queue(place.projectId, write.path, async () => {
                await this.record(job);
                this.announce(place.projectId, write.path, chatId, turnId, true);
            }).catch((e: unknown) => this.fail(write.path, e));
        }
    }

    private turnItem(chatId: string, item: ChatTurnItem): void {
        const key = `${chatId}\0${item.id}`;
        if (item.state !== 'running' && remember(this.seenTurns, key)) {
            this.endTurn(key);
        }
        if (item.checkpoint !== undefined && item.checkpointDiff !== undefined && remember(this.settledTurns, key)) {
            this.settleTurn(
                chatId,
                item.id,
                item.checkpointDiff.files.flatMap((file) => (file.kind === 'delete' || file.omitted === 'binary' ? [] : [file.path]))
            );
        }
    }

    /* The files the turn wrote stop being live; queued behind their writes, so the last event is the last word. */
    private endTurn(key: string): void {
        const turn = this.touched.get(key);
        if (turn === undefined) {
            return;
        }
        this.touched.delete(key);
        for (const path of turn.paths) {
            void this.queue(turn.projectId, path, async () => this.announce(turn.projectId, path, turn.chatId, turn.turnId, false));
        }
    }

    private settleTurn(chatId: string, turnId: string, files: readonly string[]): void {
        const place = this.options.locate(chatId);
        const chat = place === null ? null : this.options.chat(chatId);
        if (place === null || chat === null || files.length === 0) {
            return;
        }
        void this.track(
            (async () => {
                const top = await this.repositoryOf(chat.cwd);
                if (top === null) {
                    return;
                }
                for (const file of await this.unmoved(top, chat, turnId, files)) {
                    const path = await pathInProject(place.folder, join(top, file));
                    if (path === null) {
                        continue;
                    }
                    const job: Job = { projectId: place.projectId, path, chatId, turnId, chat, via: 'checkpoint', signature: { all: true, blocks: [] } };
                    await this.queue(place.projectId, path, async () => {
                        if (await this.record(job)) {
                            this.announce(place.projectId, path, chatId, turnId, false);
                        }
                    }).catch((e: unknown) => this.fail(path, e));
                }
            })().catch((e: unknown) => this.fail(`a turn in ${chat.cwd}`, e))
        );
    }

    /*
     * The files of a checkpoint diff that the turn can be guessed to have written. When HEAD moved during
     * the turn the diff also holds what a pull, a rebase or a reset brought in. A file that move touched
     * counts only while its working copy differs from HEAD after the move, and what the commits hold is
     * dropped from its runs as always; when the move cannot be read, nothing is claimed.
     */
    private async unmoved(top: string, chat: ProvenanceChat, turnId: string, files: readonly string[]): Promise<readonly string[]> {
        const heads = chat.headsOf(turnId);
        if (heads?.before === undefined || heads.after === undefined || heads.before === heads.after) {
            return files;
        }
        const moved = await filesBetweenCommits(top, heads.before, heads.after);
        if (moved === null) {
            return [];
        }
        const claimable: string[] = [];
        for (const file of files) {
            if (!moved.has(file) || !(await this.matchesCommit(top, heads.after, file))) {
                claimable.push(file);
            }
        }
        return claimable;
    }

    /* Whether the turn started from edits no commit holds; unknown when the turn has no HEAD of its start. */
    private async startedDirty(top: string | null, chat: ProvenanceChat, turnId: string, path: string, checkpoint: string[] | null): Promise<boolean> {
        const before = chat.headsOf(turnId)?.before;
        if (top === null || before === undefined || checkpoint === null) {
            return false;
        }
        const base = await linesInTree(top, before, await pathInRepository(top, path));
        return base !== null && !sameLines(base, checkpoint);
    }

    private async matchesCommit(top: string, commit: string, file: string): Promise<boolean> {
        // A file that cannot be read counts as different, and says why when its runs are noted.
        const [working, committed] = await Promise.all([readLines(join(top, file)).catch(() => null), linesInTree(top, commit, file)]);
        return working !== null && committed !== null && sameLines(working.lines, committed);
    }

    /* The runs of a record once the file changed, the old ones are cut and a commit may have taken lines over. */
    private async refreshed(stored: FileRecord, hashes: string[], path: string, top: string | null): Promise<ProvenanceRun[]> {
        const horizon = this.now() - MAX_AGE_MS;
        const mapped = mapRuns(stored.runs, stored.lineHashes, hashes).filter((run) => run.at >= horizon);
        if (top === null) {
            return mapped;
        }
        const head = await linesAtHead(top, await pathInRepository(top, path));
        return dropCommitted(mapped, hashes, head === null ? null : hashLines(head));
    }

    /* Notes what one turn wrote in one file; answers whether the file's runs changed. */
    private async record(job: Job): Promise<boolean> {
        const { projectId, path, chat } = job;
        const current = await readLines(path);
        if (current === null) {
            await this.store.remove(projectId, path);
            return false;
        }
        const hashes = hashLines(current.lines);
        const stored = await this.store.read(projectId, path);
        const top = await this.repositoryOf(dirname(path));
        const existing = stored === null ? [] : await this.refreshed(stored, hashes, path, top);
        const tree = chat.checkpointOf(job.turnId);
        const previousLines = top !== null && tree !== undefined ? await linesInTree(top, tree, await pathInRepository(top, path)) : null;
        const previous = previousLines === null ? (job.via === 'tool' ? (stored?.lineHashes ?? null) : null) : hashLines(previousLines);
        const hunks =
            previous === null
                ? job.via === 'tool'
                    ? locatedHunks(hashes, job.signature)
                    : []
                : writtenHunks(previous, previousLines, hashes, current.lines, job.signature);
        const turn = chat.turnNumberOf(job.turnId);
        const excerpt = (chat.promptOf(job.turnId) ?? '').trim().slice(0, PROVENANCE_LIMITS.promptExcerpt);
        const created: ProvenanceRun[] = [];
        for (const hunk of hunks) {
            const point = hunk.start === hunk.end;
            const gaps: Array<[number, number]> = point ? [[hunk.start, hunk.end]] : uncoveredRanges(hunk.start, hunk.end, existing);
            if (
                point &&
                existing.some((run) => lineCount(run) === 0 && run.start - 1 === hunk.start && run.chatId === job.chatId && run.turnId === job.turnId)
            ) {
                continue;
            }
            const whole = gaps.length === 1 && gaps[0]![0] === hunk.start && gaps[0]![1] === hunk.end;
            const replaced =
                previousLines !== null && hunk.trimmed !== true
                    ? previousLines.slice(hunk.baseStart, hunk.baseEnd)
                    : hunks.length === 1 && job.signature.blocks.length === 1
                      ? job.signature.blocks[0]!.removed
                      : [];
            const kept = whole ? boundedBefore(replaced) : undefined;
            for (const [from, to] of gaps) {
                created.push({
                    id: randomUUID(),
                    chatId: job.chatId,
                    turnId: job.turnId,
                    ...(turn === null ? {} : { turn }),
                    provider: chat.provider,
                    at: this.now(),
                    promptExcerpt: excerpt,
                    start: from + 1,
                    end: to,
                    ...(kept === undefined ? {} : { before: kept }),
                    review: 'pending',
                    via: job.via
                });
            }
        }
        const headLines = created.length > 0 && top !== null ? await linesAtHead(top, await pathInRepository(top, path)) : null;
        // Over a checkpoint that already differed from HEAD, the hunk and the HEAD diff can line a twin of a HEAD line up differently, so only the hunk decides.
        const unclaimed =
            headLines === null || (await this.startedDirty(top, chat, job.turnId, path, previousLines))
                ? created
                : dropCommitted(created, hashes, hashLines(headLines));
        const runs = [...existing, ...unclaimed].sort((left, right) => left.start - right.start || left.at - right.at);
        const capped = runs.length > MAX_RUNS_PER_FILE ? [...runs].sort((left, right) => right.at - left.at).slice(0, MAX_RUNS_PER_FILE) : runs;
        const changed = unclaimed.length > 0 || JSON.stringify(capped) !== JSON.stringify(stored?.runs ?? []);
        await this.persist(projectId, { version: 1, path, lineHashes: hashes, mtime: current.mtime, runs: capped }, stored === null);
        return changed;
    }

    /* A file with no runs keeps no record; a first record may push the project past what it keeps. */
    private async persist(projectId: string, record: FileRecord, created = false): Promise<void> {
        if (record.runs.length === 0) {
            await this.store.remove(projectId, record.path);
            return;
        }
        await this.store.write(projectId, record);
        if (created) {
            await this.sweep(projectId).catch((e: unknown) => this.fail(`the records of project ${projectId}`, e));
        }
    }

    /* Clears the records of files that are gone and of runs past their age, then the oldest records over the cap. */
    private async sweep(projectId: string): Promise<void> {
        const now = this.now();
        const due = now - (this.lastSweep.get(projectId) ?? -Infinity) >= SWEEP_INTERVAL_MS;
        // Counting the names first spares reading every record of a project that is neither due nor over the cap.
        if (!due && (await this.store.count(projectId)) <= MAX_FILES_PER_PROJECT) {
            return;
        }
        this.lastSweep.set(projectId, now);
        const files = await this.store.list(projectId);
        const alive: typeof files = [];
        for (const file of files) {
            const gone = await stat(file.record.path).then(() => false, isGone);
            if (gone || file.record.runs.every((run) => run.at < now - MAX_AGE_MS)) {
                await this.store.removeNamed(projectId, file.name);
            } else {
                alive.push(file);
            }
        }
        const oldest = alive.sort((left, right) => right.writtenAt - left.writtenAt).slice(MAX_FILES_PER_PROJECT);
        for (const file of oldest) {
            await this.store.removeNamed(projectId, file.name);
        }
    }
}
