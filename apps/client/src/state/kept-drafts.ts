import { z } from 'zod';
import { endpointKey } from '@/state/keys';
import { storedJson, storedKeys } from '@/state/stored-json';

const PREFIX = 'ruimte.textDraft.';

const KeptDraftSchema = z.object({
    projectId: z.string(),
    disk: z.string(),
    mtime: z.number(),
    text: z.string(),
    /* An edit nobody typed: it waits for a person's save, also after it came back. */
    staged: z.boolean()
});
export type KeptDraft = z.infer<typeof KeptDraftSchema>;

/*
 * Unsaved text of files, as this client finds it again after a reload or a quit. In `localStorage`, since a page on
 * its way out finishes no asynchronous write, and a key per file, since two windows that quit together would each write
 * a shared key from their own copy.
 */
function keptDraft(key: string) {
    return storedJson(`${PREFIX}${key}`, KeptDraftSchema);
}

/* False when the storage has no room, which leaves the text in this window alone. */
export function keepDraft(key: string, draft: KeptDraft): boolean {
    const kept = keptDraft(key);

    if (kept.write(draft)) {
        return true;
    }

    const older = kept.read();

    if (older !== null) {
        // It comes back all the same, but as text that waits for the person: saved on its own it would pass for the last they typed.
        // Written over the old record and never removed first, since a storage that refuses everything would then keep neither.
        kept.write({ ...older, staged: true });
    }

    return false;
}

/* Another window may have kept newer text of the same file since, which stays. */
export function dropKeptDraft(key: string, text: string): void {
    if (keptDraft(key).read()?.text === text) {
        keptDraft(key).remove();
    }
}

function keptKeys(endpointId: string): string[] {
    return storedKeys(`${PREFIX}${endpointKey(endpointId, '')}`).map((name) => name.slice(PREFIX.length));
}

/* Of one project, or of every project on the machine without one. */
export function keptDraftsOf(endpointId: string, projectId?: string): [key: string, draft: KeptDraft][] {
    return keptKeys(endpointId).flatMap((key) => {
        const draft = keptDraft(key).read();

        return draft !== null && (projectId === undefined || draft.projectId === projectId) ? [[key, draft] as [string, KeptDraft]] : [];
    });
}

export function forgetKeptDrafts(endpointId: string): void {
    for (const key of keptKeys(endpointId)) {
        keptDraft(key).remove();
    }
}
