import { ProjectDocumentSchema, type ProjectDocument } from '@ruimte/contracts';
import i18next from 'i18next';
import { z } from 'zod';
import { endpointKey } from '@/state/keys';
import type { KeyValueStorage } from '@/state/stored-json';

const DraftSchema = z.object({ base: ProjectDocumentSchema, document: ProjectDocumentSchema });

function keyOf(endpointId: string, projectId: string): string {
    return `ruimte.projectDraft.${endpointKey(endpointId, projectId)}`;
}

export function readProjectDraft(
    storage: KeyValueStorage | null,
    endpointId: string,
    projectId: string
): (z.infer<typeof DraftSchema> & { text: string }) | null {
    const text = storage?.getItem(keyOf(endpointId, projectId));
    return text ? { ...DraftSchema.parse(JSON.parse(text)), text } : null;
}

export function writeProjectDraft(
    storage: KeyValueStorage | null,
    endpointId: string,
    projectId: string,
    base: ProjectDocument,
    document: ProjectDocument
): string {
    if (!storage) {
        throw new Error(i18next.t('project:error.projectNotSaved'));
    }
    const key = keyOf(endpointId, projectId);
    const text = JSON.stringify({ base, document });
    storage.setItem(key, text);
    if (storage.getItem(key) !== text) {
        throw new Error(i18next.t('project:error.projectNotSaved'));
    }
    return text;
}

/* With `only` it goes when it is still that text, since another window of the project may have written its own there. */
export function dropProjectDraft(storage: KeyValueStorage | null, endpointId: string, projectId: string, only?: string | null): void {
    const key = keyOf(endpointId, projectId);
    if (only === undefined || storage?.getItem(key) === only) {
        storage?.removeItem(key);
    }
}
