import { ANSWER_TIMEOUT_MS } from '@ruimte/contracts';
import type { Area } from '../area.ts';
import type { MachineHome } from '../disk/machine-home.ts';
import { HostError } from '../hosts/provider.ts';
import type { ShownChanges } from '../hosts/shown-changes.ts';
import { withinLimit } from '../timers.ts';

interface HostAreaDeps {
    changes: Pick<ShownChanges, 'branches' | 'change' | 'checkLog'>;
    machineHome: Pick<MachineHome, 'refuse'>;
    folderOf(projectId: string): string | null;
}

/* A read of two steps may outlast the client, which then says a request was dropped instead of what is slow. */
function inTime<T>(work: Promise<T>): Promise<T> {
    return withinLimit(work, ANSWER_TIMEOUT_MS, () => new HostError('gh-failed', `The code host did not answer within ${ANSWER_TIMEOUT_MS / 1000} seconds.`));
}

/* The change of a branch, its checks and the log of one, for a person who looks at it. Nothing here writes to the host. */
export function hostArea({ changes, machineHome, folderOf }: HostAreaDeps): Area {
    const projectFolder = async (projectId: string): Promise<string> => {
        const folder = folderOf(projectId);

        if (folder === null) {
            throw new HostError('folder-missing', 'This project is not open on this machine.');
        }

        await machineHome.refuse(folder);

        return folder;
    };

    return {
        name: 'host',
        handlers: (dispatcher) => {
            dispatcher.register('host.branches', async ({ cwds, retry }) => {
                await Promise.all(cwds.map((cwd) => machineHome.refuse(cwd)));

                return await inTime(changes.branches(cwds, retry === true));
            });

            dispatcher.register('host.change', async ({ projectId, ref }) => {
                const folder = await projectFolder(projectId);

                return { change: await inTime(changes.change(folder, ref)) };
            });

            dispatcher.register('host.checkLog', async ({ projectId, ref, check, workflow, tail }) => {
                const folder = await projectFolder(projectId);

                return await inTime(changes.checkLog(folder, ref, { check, ...(workflow === undefined ? {} : { workflow }) }, tail));
            });
        }
    };
}
