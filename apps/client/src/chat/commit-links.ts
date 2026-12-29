import type { CommitLink } from '@adecore/agents-react';
import { GIT_FIND_COMMITS_MAX, type GitFoundCommit } from '@ruimte/contracts';
import i18next from 'i18next';
import { useEffect } from 'react';
import { create } from 'zustand';
import { openUiLink } from '@/chat/ui-links';
import { useEndpointId } from '@/state/current-endpoint';
import { currentProjectKey, useProject } from '@/state/project';
import { useToasts } from '@/state/toasts';
import { machineTransport } from '@/transport';
import { orNull } from '@/transport-api/transport';
import { useMachineAnswers } from '@/transport/features';

// A hash that named nothing may name a commit later, such as one a fetch brings in.
const ASK_AGAIN_MS = 60_000;

interface CommitLinks {
    found: Readonly<Record<string, GitFoundCommit>>;
}

export const useCommitLinks = create<CommitLinks>(() => ({ found: {} }));

const askedAt = new Map<string, number>();
/* The hashes to ask for at the end of this tick, by machine and folder, so a reply full of them is one request. */
const waiting = new Map<string, { endpointId: string; cwd: string; hashes: Set<string> }>();

function keyOf(endpointId: string, cwd: string, hash: string): string {
    return `${endpointId}\n${cwd}\n${hash}`;
}

/* The commits the machine has among these hashes, or null when it did not answer. */
async function findOn(endpointId: string, cwd: string, hashes: string[]): Promise<GitFoundCommit[] | null> {
    const folder = useProject.getState().current?.folder;
    const answer = await orNull(
        'git.findCommits',
        machineTransport(endpointId).request('git.findCommits', { cwd, hashes, ...(folder === undefined ? {} : { folder }) })
    );

    return answer?.commits ?? null;
}

async function ask(endpointId: string, cwd: string, hashes: string[]): Promise<void> {
    const commits = await findOn(endpointId, cwd, hashes);

    if (commits === null) {
        hashes.forEach((hash) => askedAt.delete(keyOf(endpointId, cwd, hash)));
        return;
    }

    if (commits.length > 0) {
        const entries = commits.map((commit) => [keyOf(endpointId, cwd, commit.hash), commit] as const);

        useCommitLinks.setState(({ found }) => ({ found: { ...found, ...Object.fromEntries(entries) } }));
    }
}

function flush(): void {
    const batches = [...waiting.values()];
    waiting.clear();

    for (const { endpointId, cwd, hashes } of batches) {
        const all = [...hashes];

        for (let i = 0; i < all.length; i += GIT_FIND_COMMITS_MAX) {
            void ask(endpointId, cwd, all.slice(i, i + GIT_FIND_COMMITS_MAX));
        }
    }
}

function lookFor(endpointId: string, cwd: string, hash: string): void {
    const key = keyOf(endpointId, cwd, hash);
    const now = Date.now();

    if (useCommitLinks.getState().found[key] !== undefined || now - (askedAt.get(key) ?? Number.NEGATIVE_INFINITY) < ASK_AGAIN_MS) {
        return;
    }

    askedAt.set(key, now);

    if (waiting.size === 0) {
        queueMicrotask(flush);
    }

    const place = `${endpointId}\n${cwd}`;
    const batch = waiting.get(place) ?? { endpointId, cwd, hashes: new Set() };
    batch.hashes.add(hash);
    waiting.set(place, batch);
}

/*
 * Opens a commit where the machine has it now, since the worktree it was found in may be gone. A machine that does not
 * answer says nothing about the commit, so that opens where it was.
 */
async function openCommit(endpointId: string, cwd: string, known: GitFoundCommit): Promise<void> {
    const key = keyOf(endpointId, cwd, known.hash);
    const project = currentProjectKey();
    // By its full name, since a short one may fit another commit by now.
    const answer = await findOn(endpointId, cwd, [known.sha]);

    if (currentProjectKey() !== project) {
        return;
    }

    const commit = answer === null ? known : answer[0];

    if (commit === undefined) {
        const { [key]: _gone, ...found } = useCommitLinks.getState().found;
        askedAt.set(key, Date.now());
        useCommitLinks.setState({ found });
        useToasts.getState().show({ kind: 'error', title: i18next.t('chat:uiLink.commitGone') });

        return;
    }

    useCommitLinks.setState(({ found }) => ({ found: { ...found, [key]: { ...commit, hash: known.hash } } }));
    openUiLink(endpointId, { state: 'chip', target: { type: 'Commit', sha: commit.sha }, cwd: commit.cwd });
}

/* The commit a hash in a reply names, once the chat's machine found it in its own repositories. */
export function useCommitLink(hash: string, cwd: string, endpointId: string): CommitLink | null {
    // A commit opens as a tab of this window, which reads only the workspace's machine.
    const opens = useEndpointId() === endpointId;
    const answers = useMachineAnswers(endpointId, 'git.findCommits') && opens;
    const commit = useCommitLinks((s) => s.found[keyOf(endpointId, cwd, hash)]);

    useEffect(() => {
        if (answers) {
            lookFor(endpointId, cwd, hash);
        }
    }, [answers, endpointId, cwd, hash]);

    if (commit === undefined || !opens) {
        return null;
    }

    return {
        subject: commit.subject,
        open: () => void openCommit(endpointId, cwd, commit)
    };
}
