import { resolve } from 'node:path';
import { extensionProjectPath, type GitDiffResult, type GitLogResult, type GitStatus } from '@ruimte/contracts';
import type { MachineHome } from '../disk/machine-home.ts';
import { refuseOutside } from '../fs/within.ts';
import { diffFile } from '../git/diff.ts';
import { readLog } from '../git/log.ts';
import { toplevel } from '../git/run.ts';
import type { GitStatusWatcher } from '../git/status-watcher.ts';
import { ExtensionRefusal } from './refusal.ts';

/* The repositories of a project as an extension reads them. `folder` is the project's and `repository` a folder in it. */
export interface ExtensionGitPort {
    status(folder: string, repository: string): Promise<GitStatus>;
    diff(folder: string, repository: string, path: string, staged: boolean): Promise<GitDiffResult>;
    log(folder: string, repository: string, limit: number): Promise<GitLogResult>;
}

interface ProjectGitDeps {
    machineHome: Pick<MachineHome, 'refuse' | 'refuseHolding'>;
    statuses: Pick<GitStatusWatcher, 'status'>;
}

/* The same reads a client's `git.*` requests make, always held to the project folder, past every symlink. */
export function extensionProjectGit({ machineHome, statuses }: ProjectGitDeps): ExtensionGitPort {
    const placed = async (folder: string, repository: string): Promise<string> => {
        const cwd = extensionProjectPath(folder, repository);

        if (cwd === null) {
            throw new ExtensionRefusal('outside-project', `${repository} is outside the project folder`);
        }

        await machineHome.refuse(cwd);
        await refuseOutside(cwd, folder);

        return cwd;
    };

    return {
        status: async (folder, repository) => statuses.status(await placed(folder, repository)),
        async diff(folder, repository, path, staged) {
            const cwd = await placed(folder, repository);

            // A file is named from the root of its checkout, which may hold the machine's own state.
            await machineHome.refuseHolding(resolve(await toplevel(cwd), path));

            return diffFile(cwd, path, { scope: 'worktree', staged, ignoreWhitespace: false, omitNewText: true }, null);
        },
        log: async (folder, repository, limit) => readLog(await placed(folder, repository), limit)
    };
}
