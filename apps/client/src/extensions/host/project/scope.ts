import { extensionProjectPath } from '@ruimte/contracts';
import { Refused } from '@/extensions/host/refused';
import { currentEndpointId } from '@/state/current-endpoint';
import { useProject } from '@/state/project';
import { machineTransport, type Transport } from '@/transport';
import { machineAnswers } from '@/transport/features';

export const RUN_STOPPED = 'The run was stopped';

/*
 * The machine and project a call began on, taken before its first await. Every later step goes over this one link,
 * never the facade that follows the window, and a step after an await is refused once the window shows another.
 */
export interface CallScope {
    readonly endpointId: string;
    readonly link: Transport;
    readonly projectId: string | null;
}

export function callScope(): CallScope {
    const endpointId = currentEndpointId();

    return { endpointId, link: machineTransport(endpointId), projectId: useProject.getState().current?.projectId ?? null };
}

// The transport, not the id, says which machine: a row that learns its daemon id keeps its transport under the new name.
export function assertScope(scope: CallScope): void {
    if (machineTransport(currentEndpointId()) !== scope.link || (useProject.getState().current?.projectId ?? null) !== scope.projectId) {
        throw new Refused('unavailable', 'The window moved to another machine or project during this call');
    }
}

export function currentProjectId(): string {
    const projectId = useProject.getState().current?.projectId;

    if (projectId === undefined) {
        throw new Refused('no-project', 'This needs an open project');
    }

    return projectId;
}

export function projectFolder(): string {
    const folder = useProject.getState().current?.folder;

    if (folder === undefined) {
        throw new Refused('no-project', 'This needs a project with a folder');
    }

    return folder;
}

/* A file request stays inside the project folder, whatever an extension asks for. */
export function inProject(path: string): string {
    const full = extensionProjectPath(projectFolder(), path);

    if (full === null) {
        throw new Refused('outside-project', `${path} is outside the project folder`);
    }

    return full;
}

/* The same for a read, where the machine also holds the real path, past any symlink, to the real project folder. */
export function readInProject(path: string): { path: string; within: string } {
    return { path: inProject(path), within: projectFolder() };
}

/*
 * `within` is an optional field a machine from before it leaves out without a word, so a symlink would lead there out
 * of the project. It came in the release that brought the extension API, which is what says a machine holds to it.
 */
export function assertBoundedFiles(link: Transport): void {
    if (!machineAnswers(link.connection, 'extension.call')) {
        throw new Refused('unavailable', 'This machine cannot keep a file request inside the project folder');
    }
}

/*
 * The folder a `git.*` call runs in, which the machine holds by its real path to the real project folder, so a symlink
 * in the project cannot lead to another repository. `within` came with `extension.fileCheck`; a machine before it would
 * leave it out without a word.
 */
export function inRepository(link: Transport, repository: string | undefined): { cwd: string; within: string } {
    if (!machineAnswers(link.connection, 'extension.fileCheck')) {
        throw new Refused('unavailable', 'This machine cannot keep a git call inside the project folder');
    }

    return { cwd: inProject(repository ?? '.'), within: projectFolder() };
}

/* What a call answers, or `cancelled` once its signal aborts; the work itself stops at its next step. */
export function untilAborted<Value>(signal: AbortSignal | undefined, work: () => Promise<Value>): Promise<Value> {
    if (signal === undefined) {
        return work();
    }

    return new Promise((resolve, reject) => {
        const stop = (): void => reject(new Refused('cancelled', RUN_STOPPED));

        if (signal.aborted) {
            stop();

            return;
        }

        signal.addEventListener('abort', stop, { once: true });
        void work()
            .then(resolve, reject)
            .finally(() => signal.removeEventListener('abort', stop));
    });
}
