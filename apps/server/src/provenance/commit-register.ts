import { mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { KeyedSerializer } from '@adecore/utils/async';
import { isNotFound } from '@adecore/utils/errors';
import { fileExists, writeAtomic } from '@adecore/utils/fs';
import { ProvenanceCommitChatSchema } from '@ruimte/contracts';
import { z } from 'zod';
import { FileCache } from '../disk/file-cache.ts';
import { folderKey } from '../git/checkpoints.ts';
import { readRecords } from '../git/record-file.ts';
import type { Reclaimed } from '../maintenance/maintenance.ts';
import { sweepFolder } from '../maintenance/sweep-folder.ts';

/* How many commits of one repository are kept; the oldest noted go first. */
const MAX_COMMITS = 2000;
/* How many of them stay in memory for a search, over all repositories. */
const MAX_PEEKED = 10 * MAX_COMMITS;
/* A repository on a disk that is not attached looks gone too, so its file stays this long after its last commit. */
const GONE_FOR_MS = 30 * 24 * 60 * 60 * 1000;

const ChatOriginSchema = ProvenanceCommitChatSchema.omit({ deleted: true });
export type ChatOrigin = z.infer<typeof ChatOriginSchema>;

const CommitOriginSchema = z.object({
    // Epoch milliseconds of the note, which is how the oldest is told.
    at: z.number(),
    // `turn` is what a settled turn shows; the other two know the commit, so a turn never adds to them.
    by: z.enum(['commit', 'merge', 'turn']),
    mergedFrom: z.string().optional(),
    // Empty for a commit a person made in the git panel with nothing of a chat in it.
    chats: z.array(ChatOriginSchema)
});
export type CommitOrigin = z.infer<typeof CommitOriginSchema>;

export type CommitOrigins = Map<string, CommitOrigin>;

function directoryOf(home: string): string {
    return join(home, 'commit-chats');
}

/*
 * Which chat a commit came from, one JSON file per repository under `$RUIMTE_HOME/commit-chats`, named after its main
 * checkout so every worktree reads the same one. It holds hashes, chats and turns, never a line of code.
 */
export class CommitRegister {
    private readonly dir: string;
    private readonly writes = new KeyedSerializer();
    private readonly peeked = new FileCache<ReadonlyMap<string, CommitOrigin>>({ limit: MAX_PEEKED, sizeOf: (commits) => commits.size });

    constructor(home: string) {
        this.dir = directoryOf(home);
    }

    async read(main: string): Promise<CommitOrigins> {
        return await readRecords(this.fileOf(main), 'commits', CommitOriginSchema);
    }

    /* The same as `read`, from memory while the file stays as it is, and shared by everyone who asks. */
    async peek(main: string): Promise<ReadonlyMap<string, CommitOrigin>> {
        const file = this.fileOf(main);

        return await this.peeked.get(file, [file], () => this.read(main));
    }

    async update(main: string, change: (commits: CommitOrigins) => void): Promise<void> {
        await this.writes.run(main, async () => {
            const commits = await this.read(main);
            const before = JSON.stringify([...commits]);

            change(commits);

            if (JSON.stringify([...commits]) === before) {
                return;
            }

            const kept = [...commits].sort(([, left], [, right]) => right.at - left.at).slice(0, MAX_COMMITS);

            await mkdir(this.dir, { recursive: true, mode: 0o700 });
            await writeAtomic(this.fileOf(main), JSON.stringify({ version: 1, main, commits: Object.fromEntries(kept) }));
        });
    }

    private fileOf(main: string): string {
        return join(this.dir, `${folderKey(main)}.json`);
    }
}

/* What a turn found is a guess or a match; a match takes the place of guesses, and a commit already known is left as it is. */
export function withTurn(known: CommitOrigin | undefined, chat: ChatOrigin, at: number): CommitOrigin {
    if (known === undefined) {
        return { at, by: 'turn', chats: [chat] };
    }

    const sure = known.chats.some((other) => other.certain);

    if (known.by !== 'turn' || (sure && !chat.certain)) {
        return known;
    }

    const others = known.chats.filter((other) => other.chatId !== chat.chatId && (sure || !chat.certain));

    return { ...known, chats: [...others, chat] };
}

const MainSchema = z.object({ main: z.string().min(1) });

async function mainOf(path: string): Promise<string | null> {
    try {
        return MainSchema.parse(JSON.parse(await readFile(path, 'utf8'))).main;
    } catch (e) {
        if (isNotFound(e) || e instanceof SyntaxError || e instanceof z.ZodError) {
            return null;
        }

        throw e;
    }
}

/* Clears the files of repositories whose folder is gone. */
export async function sweepCommitChats(home: string, now: number, signal: AbortSignal): Promise<Reclaimed> {
    const dir = directoryOf(home);
    const gone = new Set<string>();

    for (const name of await readdir(dir).catch(() => [])) {
        const main = await mainOf(join(dir, name));

        if (main !== null && !(await fileExists(main))) {
            gone.add(name);
        }
    }

    return await sweepFolder(dir, { expired: (name, modifiedMs) => gone.has(name) && now - modifiedMs >= GONE_FOR_MS, signal });
}
