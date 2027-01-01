import { constants } from 'node:fs';
import { chmod, copyFile, lstat, mkdir, realpath, rm } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { CodedError } from '@adecore/agents';
import { hasErrorCode, isNotFound } from '@adecore/utils/errors';
import { isWithin } from '@adecore/utils/path';
import type { GitRepo, UncopiedFile, WorktreeFilesResult } from '@ruimte/contracts';
import { z } from 'zod';
import { isMachineStatePath, type MachineHome } from '../disk/machine-home.ts';
import { toPosix } from '../disk/posix-path.ts';
import { realOfNearest, realOrSelf } from '../disk/real-path.ts';
import { errorText } from '../error-text.ts';
import { JsonFileStore } from '../json-file-store.ts';
import { ignoredPaths, listIgnoredFiles } from './ignored.ts';

const ChoiceSchema = z.object({
    // Relative to the project folder, with forward slashes.
    files: z.array(z.string()),
    // Whether a worktree made for an agent of another machine gets them too.
    peers: z.boolean()
});
type Choice = z.infer<typeof ChoiceSchema>;

const FileSchema = z.object({ projects: z.record(z.string(), ChoiceSchema) });

/* A worktree the daemon just made, as far as the files it gets go. */
export interface NewWorktree {
    path: string;
    /* The main checkout of its repository. */
    main: string;
    projectId?: string;
    /* The folder it was asked for in, which finds the project when a client named none. */
    repo: string;
    /* Made from another machine's work, or for an agent that works for one. */
    foreign: boolean;
}

interface IgnoredCopiesOptions {
    path?: string;
    folderOf(projectId: string): string | null;
    repos(folder: string): Promise<GitRepo[]>;
    checkoutOf(folder: string): Promise<{ root: string; main: string }>;
    machineHome: Pick<MachineHome, 'policy'>;
}

/* A repository of the project folder, at the checkout its files are read from. */
interface Source {
    root: string;
    main: string;
}

// Git's own files and Ruimte's are never a worktree's to receive, and a name that leaves the folder is no file of the project.
const CLOSED_PARTS = new Set(['', '.', '..', '.git', '.ruimte']);

function isPlainPath(path: string): boolean {
    return !isAbsolute(path) && !path.includes('\0') && path.split(/[\\/]/).every((part) => !CLOSED_PARTS.has(part.toLowerCase()));
}

/* What an agent or a person reads about a worktree that missed files; empty when it missed none. */
export function uncopiedSentence(files: readonly UncopiedFile[] | undefined): string {
    return files === undefined || files.length === 0
        ? ''
        : ` These ignored files of the project could not be copied into it: ${files.map((file) => `${file.path} (${file.message.replace(/\.$/, '')})`).join(', ')}.`;
}

async function copyNew(from: string, to: string, mode: number): Promise<void> {
    await mkdir(dirname(to), { recursive: true });

    try {
        await copyFile(from, to, constants.COPYFILE_EXCL);
    } catch (e) {
        if (hasErrorCode(e, 'EEXIST')) {
            return;
        }

        // Half a file would read as a whole one, and stand in the way of another try.
        await rm(to, { force: true });
        throw e;
    }

    await chmod(to, mode);
}

/*
 * The ignored files a person chose per project to go into every new worktree on this machine, such as `.env`. The
 * choice lies under `$RUIMTE_HOME` and only a person's client writes it. Files come from the project folder, never from
 * the checkout of the agent that asked, since that agent may have changed them.
 */
export class IgnoredCopies {
    private readonly options: IgnoredCopiesOptions;
    private readonly store: JsonFileStore<z.infer<typeof FileSchema>>;
    private readonly choices: Record<string, Choice>;

    constructor(options: IgnoredCopiesOptions) {
        this.options = options;
        this.store = new JsonFileStore(options.path, FileSchema, 'new worktrees get no ignored files');
        this.choices = this.store.read()?.projects ?? {};
    }

    /* What a person can choose from, with what they chose; a chosen file that is gone is only in the choice. */
    async read(projectId: string): Promise<WorktreeFilesResult> {
        const folder = await this.folderOf(projectId);
        const policy = await this.options.machineHome.policy();
        const files: WorktreeFilesResult['files'] = [];
        let truncated = false;

        for (const source of await this.sourcesOf(folder)) {
            const listed = await listIgnoredFiles(source.root);
            truncated ||= listed.truncated;

            for (const file of listed.files) {
                const absolute = join(source.root, file.path);

                if (isWithin(folder, absolute) && !isMachineStatePath(policy, absolute)) {
                    files.push({ path: toPosix(relative(folder, absolute)), size: file.size, link: file.link });
                }
            }
        }

        return { choice: this.choices[projectId] ?? null, files, truncated };
    }

    save(projectId: string, choice: Choice): void {
        const refused = choice.files.find((path) => !isPlainPath(path));

        if (refused !== undefined) {
            throw new CodedError('bad-request', `${refused} is no file inside the project folder.`);
        }

        this.choices[projectId] = { files: [...new Set(choice.files)], peers: choice.peers };
        this.store.write({ projects: this.choices });
    }

    /* Copies the chosen files into a worktree and answers the ones it could not. It never throws, since the worktree stands. */
    async copyInto(worktree: NewWorktree): Promise<UncopiedFile[]> {
        const projectId = worktree.projectId ?? this.projectAround(worktree.repo);
        const choice = projectId === null ? undefined : this.choices[projectId];

        if (projectId === null || choice === undefined || choice.files.length === 0 || (worktree.foreign && !choice.peers)) {
            return [];
        }

        try {
            const folder = await this.folderOf(projectId);
            const sources = await this.sourcesOf(folder);

            return await this.copyFrom(folder, sources, choice.files, worktree);
        } catch (e) {
            return choice.files.map((path) => ({ path, message: errorText(e) }));
        }
    }

    private async copyFrom(folder: string, sources: readonly Source[], files: readonly string[], worktree: NewWorktree): Promise<UncopiedFile[]> {
        const source = sources.find((candidate) => candidate.main === worktree.main);

        if (source === undefined) {
            return [];
        }

        // By the path inside the checkout. A file of a repository below this one goes with that repository's worktree.
        const wanted = new Map<string, string>();

        for (const path of files) {
            const absolute = join(folder, path);
            const deeper = sources.some(
                (other) => other.root.length > source.root.length && isWithin(source.root, other.root) && isWithin(other.root, absolute)
            );

            if (isPlainPath(path) && isWithin(source.root, absolute) && !deeper) {
                wanted.set(toPosix(relative(source.root, absolute)), path);
            }
        }

        const uncopied: UncopiedFile[] = [];
        const ready = new Map<string, number>();

        for (const path of wanted.keys()) {
            try {
                const mode = await this.modeToCopy(source.root, worktree.path, path);

                if (mode !== null) {
                    ready.set(path, mode);
                }
            } catch (e) {
                uncopied.push({ path: wanted.get(path)!, message: errorText(e) });
            }
        }

        // Asked at once, and only for paths without a link on the way, which git refuses to judge.
        const [ignoredHere, ignoredThere] = await Promise.all([ignoredPaths(source.root, [...ready.keys()]), ignoredPaths(worktree.path, [...ready.keys()])]);

        for (const [path, mode] of ready) {
            try {
                // An untracked file would ride along in the next commit or merge of the worktree.
                if (!ignoredHere.has(path) || !ignoredThere.has(path)) {
                    throw new Error('Git does not ignore it.');
                }

                await copyNew(join(source.root, path), join(worktree.path, path), mode);
            } catch (e) {
                uncopied.push({ path: wanted.get(path)!, message: errorText(e) });
            }
        }

        return uncopied;
    }

    /*
     * The permissions a file goes over with. Null when there is nothing to do: it is gone since the choice, or it is
     * already in the worktree through its branch, a hook or an earlier try.
     */
    private async modeToCopy(root: string, target: string, path: string): Promise<number | null> {
        const from = join(root, path);
        const to = join(target, path);
        const found = await lstat(from).catch((e: unknown) => {
            if (isNotFound(e)) {
                return null;
            }

            throw e;
        });

        if (found === null || (await lstat(to).catch(() => null)) !== null) {
            return null;
        }

        if (!found.isFile()) {
            throw new Error('Only a plain file is copied, not a link or a folder.');
        }

        // Both tops are real paths, so a difference is a link on the way, which could lead anywhere.
        if ((await realpath(dirname(from))) !== dirname(from) || (await realOfNearest(dirname(to))) !== dirname(to)) {
            throw new Error('A folder on the way to it is a link.');
        }

        if (isMachineStatePath(await this.options.machineHome.policy(), from)) {
            throw new Error('It belongs to Ruimte itself.');
        }

        return found.mode & 0o777;
    }

    /* Git answers real paths, so the folder is held against them as one. */
    private async folderOf(projectId: string): Promise<string> {
        const folder = this.options.folderOf(projectId);

        if (folder === null) {
            throw new CodedError('project-not-found', `No project ${projectId} is on this machine`);
        }

        return await realOrSelf(folder);
    }

    /* The project with a choice that a folder is in, the innermost first. */
    private projectAround(repo: string): string | null {
        const around = Object.keys(this.choices)
            .map((projectId) => ({ projectId, folder: this.options.folderOf(projectId) }))
            .filter((project): project is { projectId: string; folder: string } => project.folder !== null && isWithin(project.folder, repo))
            .sort((left, right) => right.folder.length - left.folder.length);

        return around[0]?.projectId ?? null;
    }

    /*
     * The repositories a worktree of this project can be of: the one around the folder and those inside it. A submodule
     * comes with the repository that holds it, and a worktree someone made inside the folder is no source of its own.
     */
    private async sourcesOf(folder: string): Promise<Source[]> {
        const sources: Source[] = [];

        for (const repo of await this.options.repos(folder)) {
            if (repo.kind === 'submodule' || repo.outside === true) {
                continue;
            }

            const checkout = await this.options.checkoutOf(repo.path).catch(() => null);

            if (checkout === null || (repo.kind === 'nested' && checkout.root !== checkout.main) || sources.some((source) => source.main === checkout.main)) {
                continue;
            }

            sources.push(checkout);
        }

        return sources;
    }
}
