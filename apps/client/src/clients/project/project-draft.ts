import { ProjectDocumentSchema, type ProjectDocument } from '@ruimte/contracts';
import i18next from 'i18next';
import { z } from 'zod';
import { endpointKey } from '@/state/keys';
import { storedKeys, type KeyValueStorage } from '@/state/stored-json';

const DraftSchema = z.object({ base: ProjectDocumentSchema, document: ProjectDocumentSchema });

export type ProjectDraft = z.infer<typeof DraftSchema> & { text: string };

/*
 * Each window of a project keeps a draft of its own. An auxiliary window adds its id after a colon, where `unsaved-work.ts`
 * ends the project. The window that has the project (`aux` null) keeps the key from before there was one per window.
 */
export function projectDraftKey(endpointId: string, projectId: string, aux: string | null): string {
    const key = `ruimte.projectDraft.${endpointKey(endpointId, projectId)}`;

    return aux === null ? key : `${key}:${aux}`;
}

/* The drafts of the auxiliary windows not in `alive`, which another window has to take over. */
export function goneAuxDraftKeys(storage: KeyValueStorage | null, endpointId: string, projectId: string, alive: readonly string[]): string[] {
    const start = projectDraftKey(endpointId, projectId, '');

    return storedKeys(start, storage).filter((key) => !alive.includes(key.slice(start.length)));
}

export function readProjectDraft(storage: KeyValueStorage | null, key: string): ProjectDraft | null {
    const text = storage?.getItem(key);
    return text ? { ...DraftSchema.parse(JSON.parse(text)), text } : null;
}

export function writeProjectDraft(storage: KeyValueStorage | null, key: string, base: ProjectDocument, document: ProjectDocument): string {
    if (!storage) {
        throw new Error(i18next.t('project:error.projectNotSaved'));
    }
    const text = JSON.stringify({ base, document });
    storage.setItem(key, text);
    if (storage.getItem(key) !== text) {
        throw new Error(i18next.t('project:error.projectNotSaved'));
    }
    return text;
}

/* Only while it is still that text, since another window may have written its own there: two tabs of a browser share a key. */
export function dropProjectDraft(storage: KeyValueStorage | null, key: string, text: string): void {
    if (storage?.getItem(key) === text) {
        storage.removeItem(key);
    }
}
