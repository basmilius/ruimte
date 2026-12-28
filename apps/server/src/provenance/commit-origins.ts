import { join } from 'node:path';
import type { AgentEvent } from '@adecore/agents/host';
import { type AgentKind, type ChatToolItem, type ChatTurnItem, PROVENANCE_LIMITS, type ProvenanceCommit, type ProvenanceCommitChat } from '@ruimte/contracts';
import { ClientSinks } from '../client-sinks.ts';
import { realOfNearest } from '../disk/real-path.ts';
import { errorText } from '../error-text.ts';
import { verifyRev } from '../git/run.ts';
import type { MergedWorktree, MergeNotes } from '../git/worktree-merge.ts';
import { mapLimited } from '../map-limited.ts';
import type { SessionSink } from '../wire.ts';
import { commitsBetween, filesOfCommit, type HistoryCommit, type MadeCommit, madeSince, stagedFiles } from './commit-history.ts';
import { type ChatOrigin, type CommitOrigin, type CommitOrigins as Known, CommitRegister, withTurn } from './commit-register.ts';
import type { FileWriter, ProvenanceChat } from './provenance-service.ts';
import { toolWrites } from './tool-writes.ts';

/* How many turns that are not settled are kept with what they wrote; one that ends without a checkpoint never settles. */
const MAX_OPEN_TURNS = 200;
const PARALLEL_COMMITS = 4;

interface Checkout {
    root: string;
    main: string;
}

interface AboutChat {
    title: string;
    provider: AgentKind;
    openedBy?: string;
}

interface CommitOriginsOptions {
    home: string;
    /* The checkout a folder is in and the main checkout of its repository; null outside a repository. */
    checkoutOf(folder: string): Promise<Checkout | null>;
    /* What a chat that runs says about its turns; null for one that is not loaded. */
    chat(chatId: string): ProvenanceChat | null;
    /* Who wrote the uncommitted lines of these files; null when no project holds the checkout, so nobody can tell. */
    writersOf(root: string, files: readonly string[]): Promise<Map<string, FileWriter[]> | null>;
    /* Null for a node that is no chat, and for a chat this machine no longer has. */
    about(chatId: string): Promise<AboutChat | null>;
    projectOf(chatId: string): string | null;
    holders(projectId: string): string[];
    now: () => number;
}

/* What is known of a commit before git makes it, since the provenance of its files ends with it. */
export interface CommitDraft extends Checkout {
    cwd: string;
    before: string | undefined;
    writers: Map<string, FileWriter[]> | null;
    loose: Set<string>;
}

/*
 * Notes which chat a commit came from: a commit of the git panel, the merge of a worktree and a turn in which HEAD moved.
 * It only notes. A failure is logged, and the commit or the merge it stood beside goes on.
 */
export class CommitOrigins implements MergeNotes {
    private readonly register: CommitRegister;
    private readonly options: CommitOriginsOptions;
    private readonly sinks = new ClientSinks();
    private readonly pending = new Set<Promise<unknown>>();
    /* The files the tools of an open turn wrote, with the moment of the first write. */
    private readonly written = new Map<string, Map<string, number>>();
    /* The merges that wait for a person, by the checkout they wait in. */
    private readonly waiting = new Map<string, MergedWorktree>();

    constructor(options: CommitOriginsOptions) {
        this.options = options;
        this.register = new CommitRegister(options.home);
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
        const { item } = event.payload.event;

        if (item.kind === 'tool' && item.state === 'done' && item.turnId !== null) {
            this.toolItem(chatId, item.turnId, item);
        } else if (item.kind === 'turn' && item.checkpointHeadAfter !== undefined) {
            this.turnItem(chatId, item);
        }
    }

    /* Resolves once everything the events asked for is on disk. */
    async idle(): Promise<void> {
        while (this.pending.size > 0) {
            await Promise.allSettled([...this.pending]);
        }
    }

    /* The chats behind these commits, with their titles as they are now. */
    async read(cwd: string, hashes: readonly string[]): Promise<ProvenanceCommit[]> {
        const checkout = await this.options.checkoutOf(cwd);

        if (checkout === null) {
            return [];
        }

        const known = await this.register.read(checkout.main);
        const asked = [...new Set(hashes)].flatMap((hash) => {
            const origin = known.get(hash);

            return origin === undefined || origin.chats.length === 0 ? [] : [{ hash, origin }];
        });
        const ids = [...new Set(asked.flatMap(({ origin }) => origin.chats.map((chat) => chat.chatId)))];
        const about = new Map(await mapLimited(ids, PARALLEL_COMMITS, async (id) => [id, await this.options.about(id)] as const));

        return asked.map(({ hash, origin }) => ({
            hash,
            ...(origin.mergedFrom === undefined ? {} : { mergedFrom: origin.mergedFrom }),
            chats: origin.chats.map((chat): ProvenanceCommitChat => {
                const now = about.get(chat.chatId) ?? null;

                return now === null ? { ...chat, deleted: true } : { ...chat, title: now.title || chat.title };
            })
        }));
    }

    /* The chats these commits came from for certain, as the register names them; no chat is opened for it, so a search may ask as it is typed. */
    async certainChats(cwd: string, hashes: readonly string[]): Promise<Map<string, ChatOrigin[]>> {
        const checkout = await this.options.checkoutOf(cwd);
        const known = checkout === null ? null : await this.register.peek(checkout.main);

        return new Map(
            hashes.flatMap((hash) => {
                const chats = known?.get(hash)?.chats.filter((chat) => chat.certain) ?? [];

                return chats.length === 0 ? [] : [[hash, chats] as const];
            })
        );
    }

    /* Reads who wrote what a commit of the git panel is about to hold. */
    async draft(cwd: string, all: boolean): Promise<CommitDraft | null> {
        try {
            const checkout = await this.options.checkoutOf(cwd);

            if (checkout === null) {
                return null;
            }

            const [{ files, loose }, before] = await Promise.all([stagedFiles(checkout.root, all), headOf(checkout.root)]);

            return { ...checkout, cwd, before, loose, writers: await this.options.writersOf(checkout.root, files) };
        } catch (e) {
            this.fail(`the chats of a commit in ${cwd}`, e);

            return null;
        }
    }

    /* Notes the commit that was drafted, also when a push after it failed. */
    async committed(draft: CommitDraft | null, amended: boolean): Promise<void> {
        if (draft === null) {
            return;
        }

        try {
            const after = await headOf(draft.root);

            if (after === undefined || after === draft.before || (await this.resumed(draft.cwd))) {
                return;
            }

            const files = await filesOfCommit(draft.root, after);
            const found = await this.originsOf(files, draft);

            await this.note(draft.main, (known) => {
                const earlier = amended && draft.before !== undefined ? (known.get(draft.before)?.chats ?? []) : [];
                const chats = [...found, ...earlier.filter((chat) => found.every((other) => other.chatId !== chat.chatId))];

                // A commit nobody could tell the files of stays open, so a turn around it can still say it was at work.
                if (draft.writers !== null || chats.length > 0) {
                    known.set(after, { at: this.options.now(), by: 'commit', chats });
                }
            });
        } catch (e) {
            this.fail(`the chats of a commit in ${draft.cwd}`, e);
        }
    }

    async done(merge: MergedWorktree): Promise<void> {
        try {
            await this.merged(merge);
        } catch (e) {
            this.fail(`the merge of ${merge.branch}`, e);
        }
    }

    waits(merge: MergedWorktree): void {
        // A squash leaves nothing in the commit that says it is the one that waited.
        if (merge.strategy === 'merge') {
            this.waiting.set(merge.cwd, merge);
        }
    }

    /* Notes a worktree merge that waited for a person, once its commit is there. */
    async resumed(cwd: string): Promise<boolean> {
        try {
            const root = (await this.options.checkoutOf(cwd))?.root;
            const merge = root === undefined ? undefined : this.waiting.get(root);

            if (merge === undefined || !(await this.merged(merge))) {
                return false;
            }

            this.waiting.delete(merge.cwd);

            return true;
        } catch (e) {
            this.fail(`the merge in ${cwd}`, e);

            return false;
        }
    }

    /*
     * Every commit a merge brought in is the chat's the worktree was made for, unless it is already known to be another's,
     * such as a child whose worktree was merged into this one. Answers whether the merge is in the target.
     */
    private async merged(merge: MergedWorktree): Promise<boolean> {
        const after = await headOf(merge.cwd);

        if (after === undefined || after === merge.before) {
            return false;
        }

        const [branch, arrived] = await Promise.all([commitsBetween(merge.cwd, merge.before, merge.tip), commitsBetween(merge.cwd, merge.before, after)]);
        const joins = arrived.filter((commit) => commit.parents.includes(merge.tip) && branch.every((other) => other.hash !== commit.hash));

        if (merge.strategy === 'merge' && joins.length === 0) {
            return false;
        }

        const commits = merge.strategy === 'merge' ? [...branch, ...joins] : arrived;
        const owner = merge.nodeId === undefined ? null : await this.origin(merge.nodeId, { certain: true });

        await this.note(merge.main, (known) => {
            for (const commit of commits) {
                const earlier = known.get(commit.hash) ?? known.get(twinOf(commit, branch)?.hash ?? '');
                const chats =
                    merge.strategy === 'squash' ? union(branch.map((other) => known.get(other.hash)?.chats ?? []).concat([owner === null ? [] : [owner]])) : [];

                known.set(commit.hash, {
                    at: this.options.now(),
                    by: 'merge',
                    mergedFrom: merge.branch,
                    chats: ownedBy(owner, merge.strategy === 'squash' ? chats : (earlier?.chats ?? []))
                });
            }
        });

        return true;
    }

    private toolItem(chatId: string, turnId: string, item: ChatToolItem): void {
        const chat = this.options.chat(chatId);
        const writes = chat === null ? [] : toolWrites(item, chat.cwd);

        if (writes.length === 0) {
            return;
        }

        const key = turnKey(chatId, turnId);
        const files = this.written.get(key) ?? new Map<string, number>();

        this.written.set(key, files);

        for (const { path } of writes) {
            if (!files.has(path)) {
                files.set(path, this.options.now());
            }
        }

        if (this.written.size > MAX_OPEN_TURNS) {
            this.written.delete(this.written.keys().next().value!);
        }
    }

    private turnItem(chatId: string, item: ChatTurnItem): void {
        const key = turnKey(chatId, item.id);
        const files = this.written.get(key) ?? new Map<string, number>();
        const chat = this.options.chat(chatId);
        const after = item.checkpointHeadAfter;

        this.written.delete(key);

        if (chat === null || after === undefined || after === item.checkpointHead) {
            return;
        }

        const turn = chat.turnNumberOf(item.id);
        const prompt = excerptOf(chat.promptOf(item.id));
        const facts = { turnId: item.id, ...(turn === null ? {} : { turn }), ...(prompt === '' ? {} : { prompt }) };
        const work = this.settle(chatId, chat.cwd, { before: item.checkpointHead, after, startedAt: item.createdAt }, files, facts).catch((e: unknown) =>
            this.fail(`the commits of a turn in ${chat.cwd}`, e)
        );

        this.pending.add(work);
        void work.then(() => this.pending.delete(work));
    }

    /* Goes over the commits a turn left HEAD on, of which only those made in this checkout while it ran can be its own. */
    private async settle(
        chatId: string,
        cwd: string,
        heads: { before: string | undefined; after: string; startedAt: number },
        written: ReadonlyMap<string, number>,
        facts: Partial<ChatOrigin>
    ): Promise<void> {
        const checkout = await this.options.checkoutOf(cwd);

        if (checkout === null) {
            return;
        }

        const { root, main } = checkout;
        const [arrived, left, made] = await Promise.all([
            commitsBetween(root, heads.before, heads.after),
            heads.before === undefined ? [] : commitsBetween(root, heads.after, heads.before),
            madeSince(root, Math.floor(heads.startedAt / 1000))
        ]);
        const files = await realFiles(written);
        const claims = await mapLimited(
            arrived.filter((commit) => made.has(commit.hash)),
            PARALLEL_COMMITS,
            async (commit) => {
                const entry = made.get(commit.hash)!;

                return { commit, entry, twin: twinOf(commit, left), certain: await wroteAll(root, commit.hash, files, entry) };
            }
        );

        if (claims.length === 0) {
            return;
        }

        const [sure, guess] = await Promise.all([this.origin(chatId, { ...facts, certain: true }), this.origin(chatId, { ...facts, certain: false })]);

        if (sure === null || guess === null) {
            return;
        }

        await this.note(main, (known) => {
            for (const { commit, entry, twin, certain } of claims) {
                const earlier = twin === undefined ? undefined : known.get(twin.hash);

                if (earlier !== undefined && !known.has(commit.hash)) {
                    known.set(commit.hash, earlier);
                }

                // A rebase writes a commit again without writing what is in it, so it stays with whoever it came from.
                if (twin === undefined || entry.amended) {
                    known.set(commit.hash, withTurn(known.get(commit.hash), certain ? sure : guess, this.options.now()));
                }
            }
        });
    }

    private async originsOf(files: readonly string[], draft: CommitDraft): Promise<ChatOrigin[]> {
        const chats = new Map<string, { latest: FileWriter; certain: boolean }>();

        for (const file of files) {
            for (const writer of draft.writers?.get(file) ?? []) {
                const chat = chats.get(writer.chatId);
                const certain = writer.reported && !draft.loose.has(file);

                chats.set(writer.chatId, {
                    latest: chat === undefined || writer.at > chat.latest.at ? writer : chat.latest,
                    certain: certain || chat?.certain === true
                });
            }
        }

        const found = await mapLimited([...chats.values()], PARALLEL_COMMITS, ({ latest, certain }) =>
            this.origin(latest.chatId, {
                turnId: latest.turnId,
                ...(latest.turn === undefined ? {} : { turn: latest.turn }),
                ...(latest.prompt === '' ? {} : { prompt: latest.prompt }),
                certain
            })
        );

        return found.filter((chat) => chat !== null);
    }

    private async origin(chatId: string, facts: Partial<ChatOrigin> & Pick<ChatOrigin, 'certain'>): Promise<ChatOrigin | null> {
        const about = await this.options.about(chatId);

        return about === null
            ? null
            : { ...facts, chatId, title: about.title, provider: about.provider, ...(about.openedBy === undefined ? {} : { openedBy: about.openedBy }) };
    }

    /* Writes the register and tells the clients which commits it now knows a chat of. */
    private async note(main: string, change: (known: Known) => void): Promise<void> {
        const changed = new Map<string, CommitOrigin>();

        await this.register.update(main, (known) => {
            const before = new Map(known);

            change(known);

            for (const [hash, origin] of known) {
                if (before.get(hash) !== origin) {
                    changed.set(hash, origin);
                }
            }
        });

        const projects = new Map<string, Set<string>>();

        for (const [hash, origin] of changed) {
            for (const { chatId } of origin.chats) {
                const projectId = this.options.projectOf(chatId);

                if (projectId !== null) {
                    projects.set(projectId, (projects.get(projectId) ?? new Set()).add(hash));
                }
            }
        }

        for (const [projectId, hashes] of projects) {
            for (const clientId of this.options.holders(projectId)) {
                this.sinks.to(clientId, { event: 'provenance.committed', payload: { projectId, hashes: [...hashes] } });
            }
        }
    }

    private fail(what: string, e: unknown): void {
        console.error(`Noting ${what} failed:`, errorText(e));
    }
}

function turnKey(chatId: string, turnId: string): string {
    return `${chatId}\0${turnId}`;
}

function excerptOf(prompt: string | null): string {
    return (prompt ?? '').trim().slice(0, PROVENANCE_LIMITS.promptExcerpt);
}

async function headOf(root: string): Promise<string | undefined> {
    return (await verifyRev('HEAD', root)) ?? undefined;
}

/* The commit this one was before a rebase gave it another hash. */
function twinOf(commit: HistoryCommit, left: readonly HistoryCommit[]): HistoryCommit | undefined {
    return left.find((other) => other.identity === commit.identity);
}

/* A commit is the turn's for certain when the CLI reported a write to each of its files before it was made. */
async function wroteAll(root: string, hash: string, written: ReadonlyMap<string, number>, made: MadeCommit): Promise<boolean> {
    const files = await filesOfCommit(root, hash);

    return files.length > 0 && files.every((file) => Math.floor((written.get(join(root, file)) ?? Infinity) / 1000) <= made.at);
}

/* Git names its root with every link resolved, while a tool names a file as the project was opened. A file the commit deleted may have taken its folder along. */
async function realFiles(written: ReadonlyMap<string, number>): Promise<Map<string, number>> {
    return new Map(await Promise.all([...written].map(async ([path, at]) => [await realOfNearest(path), at] as const)));
}

/* Chats that are known for certain keep a commit; without one it is the owner's, with the turn a guess had for them. */
function ownedBy(owner: ChatOrigin | null, chats: readonly ChatOrigin[]): ChatOrigin[] {
    const certain = chats.filter((chat) => chat.certain);

    if (certain.length > 0 || owner === null) {
        return certain.length > 0 ? certain : [...chats];
    }

    const guess = chats.find((chat) => chat.chatId === owner.chatId);

    return [guess === undefined ? owner : { ...guess, certain: true }];
}

function union(lists: ReadonlyArray<readonly ChatOrigin[]>): ChatOrigin[] {
    const chats = new Map<string, ChatOrigin>();

    for (const chat of lists.flat()) {
        const known = chats.get(chat.chatId);

        if (known === undefined || (chat.certain && !known.certain)) {
            chats.set(chat.chatId, chat);
        }
    }

    return [...chats.values()];
}
