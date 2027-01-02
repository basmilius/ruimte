import { createHash } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { basename, isAbsolute, resolve } from 'node:path';
import { CodedError } from '@adecore/agents';
import type { RequestType } from '@ruimte/contracts';

/*
 * The host role (`--host-role`): the quiet machine a desktop app in machine mode `none` runs beside itself, for the
 * extensions that need a machine on this computer and for nothing else. It opens no project, goes on no account, and
 * is reached by the app alone: the flags keep it on loopback with the door and the broker off (`config.ts`), and this
 * refuses what would make it a workspace or put it on an account.
 */

export class HostRoleError extends CodedError<'host-role' | 'bad-request'> {}

const NO_PROJECTS = 'This machine only runs extensions for the app on this computer, and opens no project';
const NO_ACCOUNT = 'This machine only runs extensions for the app on this computer, and goes on no account';

/* Why a machine in the host role does not answer a request, or null for one it does. */
export function hostRoleRefusal(type: RequestType): string | null {
    if (type.startsWith('project.')) {
        return NO_PROJECTS;
    }

    return type === 'endpoint.signRegistration' ? NO_ACCOUNT : null;
}

/* The same for `ruimte login` and `ruimte join`, which ask over HTTP on the local secret. */
export const HOST_ROLE_ACCOUNT_REFUSAL = NO_ACCOUNT;

/* A folder as the machine sources are asked about it. */
export interface HostFolder {
    id: string;
    name: string;
    folder: string;
}

/*
 * The folders the app picked for the machine sources of a machine in the host role, in memory alone: it opens no
 * project, so a source is asked about one of these instead, under an id the requests about a start take. The id comes
 * from the path, so the app names the same folder the same way after a restart of either.
 */
export class HostFolders {
    private readonly folders = new Map<string, HostFolder>();

    async name(folder: string): Promise<HostFolder> {
        if (!isAbsolute(folder)) {
            throw new HostRoleError('bad-request', `${folder} is no absolute path`);
        }

        const path = resolve(folder);
        const found = await stat(path).catch(() => null);

        if (found === null || !found.isDirectory()) {
            throw new HostRoleError('bad-request', `${path} is no folder on this computer`);
        }

        const named = { id: `folder-${createHash('sha256').update(path).digest('hex').slice(0, 16)}`, name: basename(path), folder: path };

        this.folders.set(named.id, named);

        return named;
    }

    get(id: string): HostFolder | null {
        return this.folders.get(id) ?? null;
    }
}
