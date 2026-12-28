import { messageOf } from '@adecore/ui';
import type { UncopiedFile, WorktreeFilesChoice, WorktreeFilesResult } from '@ruimte/contracts';
import i18next from 'i18next';
import { useEffect, useState } from 'react';
import { isEnvFile } from '@/paths/file-path';
import type { Transport } from '@/transport-api/transport';
import { useMachineAnswers } from '@/transport/features';
import { transportFor } from '@/transport/index';

/* What the list proposes to a person who never chose: the env files, which a project needs to run and never commits. */
function proposedFiles(result: WorktreeFilesResult): string[] {
    return result.files.filter((file) => !file.link && isEnvFile(file.path)).map((file) => file.path);
}

/* The chosen files that are still there; from a list that was cut nobody can tell which are gone. */
export function presentFiles(result: WorktreeFilesResult): string[] {
    const listed = new Set(result.files.map((file) => file.path));

    return (result.choice?.files ?? []).filter((path) => result.truncated || listed.has(path));
}

function requireTransport(endpointId: string): Transport {
    const transport = transportFor(endpointId);

    if (transport === null) {
        throw new Error(i18next.t('shell:worktreeFiles.failed'));
    }

    return transport;
}

/* Tries the files a new worktree missed again, and answers the ones it still misses. */
export async function copyWorktreeFilesAgain(endpointId: string, projectId: string, path: string): Promise<UncopiedFile[]> {
    return (await requireTransport(endpointId).request('git.worktreeFilesCopy', { projectId, path })).uncopied;
}

export interface WorktreeFiles {
    /* Null until the machine answered. */
    result: WorktreeFilesResult | null;
    /* Why the files could not be read. */
    unread: string | null;
    /* The files that go along as the list stands now, saved or not. */
    picked: ReadonlySet<string>;
    /* Whether a person is picking, so the list stands open. */
    editing: boolean;
    edit(): void;
    cancel(): void;
    toggle(path: string, on: boolean): void;
    /* Keeps the picked files as the choice for every new worktree. */
    save(): Promise<void>;
    setPeers(on: boolean): Promise<void>;
}

/* The ignored files every new worktree of a project gets on its machine; null on a machine from before them. */
export function useWorktreeFiles(endpointId: string, projectId: string | null): WorktreeFiles | null {
    const answers = useMachineAnswers(endpointId, 'git.worktreeFiles');
    const [read, setRead] = useState<{ projectId: string; result: WorktreeFilesResult | null; unread: string | null } | null>(null);
    const [draft, setDraft] = useState<ReadonlySet<string> | null>(null);

    useEffect(() => {
        const transport = transportFor(endpointId);

        if (!answers || transport === null || projectId === null) {
            return;
        }

        let current = true;

        transport
            .request('git.worktreeFiles', { projectId })
            .then((result) => {
                if (current) {
                    setRead({ projectId, result, unread: null });
                }
            })
            .catch((e: unknown) => {
                if (current) {
                    setRead({ projectId, result: null, unread: messageOf(e, i18next.t('shell:worktreeFiles.unread')) });
                }
            });

        return () => {
            current = false;
        };
    }, [endpointId, projectId, answers]);

    if (!answers || projectId === null) {
        return null;
    }

    const shown = read?.projectId === projectId ? read : null;
    const result = shown?.result ?? null;
    const choice = result?.choice ?? null;
    const standing = new Set(choice?.files ?? (result === null ? [] : proposedFiles(result)));
    const picked = draft ?? standing;

    async function write(next: WorktreeFilesChoice): Promise<void> {
        if (projectId === null || result === null) {
            return;
        }

        await requireTransport(endpointId).request('git.worktreeFilesSave', { projectId, ...next });
        setRead({ projectId, result: { ...result, choice: next }, unread: null });
    }

    return {
        result,
        unread: shown?.unread ?? null,
        picked,
        editing: draft !== null,
        edit: () => setDraft(standing),
        cancel: () => setDraft(null),
        toggle: (path, on) => {
            const next = new Set(picked);

            if (on) {
                next.add(path);
            } else {
                next.delete(path);
            }

            setDraft(next);
        },
        save: async () => {
            await write({ files: [...picked], peers: choice?.peers ?? false });
            setDraft(null);
        },
        setPeers: (peers) => write({ files: choice?.files ?? [], peers })
    };
}
