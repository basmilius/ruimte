import { messageOf } from '@adecore/ui';
import { IGNORED_COPY_MAX_BYTES, type FsReadContent, type GitIgnoredFilesResult } from '@ruimte/contracts';

export type RemoteProtocol = 'ssh' | 'https';

// `git@host:owner/repo.git`, the short SSH form most hosts show. The user may be left out (`host.example.com:repo.git`), and a single letter before the colon is a Windows drive.
const SCP_LIKE = /^(?:([A-Za-z0-9._+-]+)@)?([A-Za-z0-9.-]{2,}):(?!\/\/)(.+)$/;

export function protocolOf(url: string): RemoteProtocol | null {
    if (/^https?:\/\//.test(url)) {
        return 'https';
    }
    if (/^ssh:\/\//.test(url) || hostAndPath(url)?.scp === true) {
        return 'ssh';
    }
    return null;
}

function hostAndPath(url: string): { host: string; path: string; scp?: true } | null {
    const scp = SCP_LIKE.exec(url);
    if (scp !== null && (scp[1] !== undefined || scp[2]!.includes('.'))) {
        return { host: scp[2]!, path: scp[3]!, scp: true };
    }
    try {
        const parsed = new URL(url);
        if (!['http:', 'https:', 'ssh:'].includes(parsed.protocol) || parsed.hostname === '') {
            return null;
        }
        return { host: parsed.hostname, path: parsed.pathname.replace(/^\//, '') };
    } catch {
        return null;
    }
}

/* Azure DevOps writes the two protocols with different hosts and paths, and legacy `*.visualstudio.com` puts the organization in the host. */
const AZURE_SSH_PATH = /^v3\/([^/]+)\/([^/]+)\/(.+)$/;
const AZURE_HTTPS_PATH = /^([^/]+)\/([^/]+)\/_git\/(.+)$/;
const VISUAL_STUDIO_PATH = /^(?:DefaultCollection\/)?([^/]+)\/_git\/(.+)$/;
const VISUAL_STUDIO_HOST = /^([A-Za-z0-9-]+)\.visualstudio\.com$/;

function httpsUrl(host: string, path: string): string {
    const azure = host === 'ssh.dev.azure.com' ? AZURE_SSH_PATH.exec(path) : null;

    if (azure !== null) {
        return `https://dev.azure.com/${azure[1]}/${azure[2]}/_git/${azure[3]}`;
    }

    const visualStudio = host === 'vs-ssh.visualstudio.com' ? AZURE_SSH_PATH.exec(path) : null;

    if (visualStudio !== null) {
        return `https://${visualStudio[1]}.visualstudio.com/${visualStudio[2]}/_git/${visualStudio[3]}`;
    }

    return `https://${host}/${path}`;
}

function sshUrl(host: string, path: string): string {
    const azure = host === 'dev.azure.com' ? AZURE_HTTPS_PATH.exec(path) : null;

    if (azure !== null) {
        return `git@ssh.dev.azure.com:v3/${azure[1]}/${azure[2]}/${azure[3]}`;
    }

    const organization = VISUAL_STUDIO_HOST.exec(host)?.[1];
    const visualStudio = organization === undefined ? null : VISUAL_STUDIO_PATH.exec(path);

    if (organization !== undefined && visualStudio !== null) {
        // Here the ssh user is the organization, not `git`.
        return `${organization}@vs-ssh.visualstudio.com:v3/${organization}/${visualStudio[1]}/${visualStudio[2]}`;
    }

    return `git@${host}:${path}`;
}

/*
 * The same repository over the other protocol, the way a hosting service writes both: `git@host:path`
 * and `https://host/path`, and the own forms of Azure DevOps. A URL that already is the protocol asked for
 * comes back as it is, so its port or user stay. Going to https drops the ssh user, and going to ssh
 * assumes `git` where the host names no other. Null when the URL is no remote.
 */
export function remoteUrlAs(url: string, protocol: RemoteProtocol): string | null {
    const current = protocolOf(url);
    if (current === null) {
        return null;
    }
    if (current === protocol) {
        return url;
    }
    const parts = hostAndPath(url);
    if (parts === null) {
        return null;
    }
    return protocol === 'https' ? httpsUrl(parts.host, parts.path) : sshUrl(parts.host, parts.path);
}

export function repositoryName(url: string): string {
    const path = hostAndPath(url)?.path ?? url;
    const last = path.replace(/\/+$/, '').split('/').at(-1) ?? '';
    return last.replace(/\.git$/, '') || 'repository';
}

type CopySkip = 'link' | 'too-large';

export interface CopyCandidate {
    path: string;
    size: number;
    mode: number;
    skip: CopySkip | null;
    checked: boolean;
}

/* `.env`, `.env.local`, `app/.env.production`: what a project almost always needs to run and never commits. */
function isEnvFile(path: string): boolean {
    return /^\.env/.test(path.split('/').at(-1) ?? '');
}

// What a file is copied with when its machine did not say: only its owner reads it.
const PRIVATE_MODE = 0o600;

// Group and others may read it, which is what a machine that writes 0644 gives every file anyway.
function readableByAll(mode: number): boolean {
    return (mode & 0o044) === 0o044;
}

/* The ignored files as the list shows them: `.env*` checked, links and anything over the limit never copied. */
export function copyCandidates(listed: GitIgnoredFilesResult): CopyCandidate[] {
    return listed.files.map((file) => {
        const skip: CopySkip | null = file.link ? 'link' : file.size > IGNORED_COPY_MAX_BYTES ? 'too-large' : null;
        return { path: file.path, size: file.size, mode: file.mode ?? PRIVATE_MODE, skip, checked: skip === null && isEnvFile(file.path) };
    });
}

export type CopyOutcome =
    | { path: string; copied: true }
    | { path: string; copied: false; reason: 'binary' | 'too-large' | 'link' | 'private' | 'failed'; message?: string };

interface CopyIo {
    read(path: string): Promise<FsReadContent>;
    write(path: string, text: string, mode: number): Promise<void>;
    /* Whether the machine written to makes a file with the bits it is given; one that does not makes every file 0644. */
    keepsMode: boolean;
}

function joined(root: string, path: string): string {
    return `${root.replace(/\/+$/, '')}/${path}`;
}

/*
 * Copies text files from one checkout into its clone through the client: read on the one machine,
 * written on the other with the permission bits it has here, one at a time so a large list never holds
 * every file in memory. A file that is not text, too large, private to a machine that would widen it,
 * or fails says so and the rest go on.
 */
export async function copyIgnoredFiles(
    files: readonly CopyCandidate[],
    from: string,
    to: string,
    io: CopyIo,
    onCopied?: (done: number) => void
): Promise<CopyOutcome[]> {
    const outcomes: CopyOutcome[] = [];
    for (const file of files) {
        outcomes.push(await copyOne(file, from, to, io));
        onCopied?.(outcomes.length);
    }
    return outcomes;
}

async function copyOne(file: CopyCandidate, from: string, to: string, io: CopyIo): Promise<CopyOutcome> {
    if (file.skip !== null) {
        return { path: file.path, copied: false, reason: file.skip };
    }
    if (!io.keepsMode && !readableByAll(file.mode)) {
        return { path: file.path, copied: false, reason: 'private' };
    }
    try {
        const read = await io.read(joined(from, file.path));
        if (read.kind === 'binary') {
            return { path: file.path, copied: false, reason: 'binary' };
        }
        if (read.kind === 'too-large' || read.size > IGNORED_COPY_MAX_BYTES) {
            return { path: file.path, copied: false, reason: 'too-large' };
        }
        await io.write(joined(to, file.path), read.text, file.mode);
        return { path: file.path, copied: true };
    } catch (e) {
        return { path: file.path, copied: false, reason: 'failed', message: messageOf(e) };
    }
}
