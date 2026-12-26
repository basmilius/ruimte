import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { FakeWatch } from '@adecore/agents/testing';
import type { CommandApprovals } from '../sessions/command-approvals.ts';
import { LaunchStore, type WorktreeTaskChoices } from './store.ts';

/** The tasks chosen for worktrees, by project, kept in `chosen`. */
export function choicesIn(chosen: Record<string, string> = {}): WorktreeTaskChoices {
    return {
        choiceOf: (projectId) => (chosen[projectId] === undefined ? null : { launchId: chosen[projectId] }),
        choose: async (projectId, launchId) => {
            if (launchId === null) {
                delete chosen[projectId];
            } else {
                chosen[projectId] = launchId;
            }
        }
    };
}

/** The store over project `p1` in `folder`, with its watch faked. */
export function launchStoreFor(
    folder: string,
    approvals: CommandApprovals,
    fake: FakeWatch,
    options: Partial<ConstructorParameters<typeof LaunchStore>[0]> = {}
): LaunchStore {
    return new LaunchStore({
        projects: { folderOf: (projectId) => (projectId === 'p1' ? folder : null), worktreePaths: () => Promise.resolve([]) },
        approvals,
        afterSettle: choicesIn(),
        beforeStart: choicesIn(),
        seams: fake,
        ...options
    });
}

/** Edits the first launch in `launches.json` behind the store's back and delivers the watch event for it. */
export async function editLaunchOnDisk(
    fake: FakeWatch,
    folder: string,
    where: 'shared' | 'private',
    edit: (launch: Record<string, unknown>) => void
): Promise<void> {
    const directory = where === 'shared' ? join(folder, '.ruimte') : join(folder, '.ruimte', 'private');
    const path = join(directory, 'launches.json');
    const file = JSON.parse(await readFile(path, 'utf8'));
    edit(file.launches[0]);
    await writeFile(path, JSON.stringify(file));
    fake.on(directory).emit('launches.json');
    await fake.settle();
}
