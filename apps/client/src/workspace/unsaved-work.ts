import i18next from 'i18next';
import { z } from 'zod';
import { basenameOf } from '@/paths/file-path';
import { defaultDiagrams } from '@/state/diagram';
import { defaultDrawings } from '@/state/drawing';
import { endpointKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { useProjectList } from '@/state/project-list';
import { browserStorage, storedKeys } from '@/state/stored-json';
import { textDrafts, type UnsavedText } from '@/state/text-drafts';
import { windowWorkspace } from '@/workspace/window';

const NAMED = 3;

/* Where `project-draft.ts` and `file-editor-client.ts` keep edits the machine did not take, each followed by the project. */
const KEPT_EDITS = ['ruimte.projectDraft.', 'ruimte.fileDraft.'];

const KeptNameSchema = z.object({ document: z.object({ name: z.string() }) });

function parsed(raw: string): unknown {
    try {
        return JSON.parse(raw);
    } catch {
        return null;
    }
}

interface KeptEdits {
    readonly storageKey: string;
    readonly projectId: string;
    readonly raw: string;
}

/* What a question named, which is all its yes may take away: a copy written after it stays. */
export interface UnsavedWork {
    /* Names what is not saved and would be lost. */
    readonly line: string;
    readonly texts: readonly UnsavedText[];
    readonly edits: readonly KeptEdits[];
}

function keptEdits(endpointId: string, projectId?: string): KeptEdits[] {
    return KEPT_EDITS.flatMap((prefix) => {
        const start = `${prefix}${endpointKey(endpointId, '')}`;

        // A view, or the auxiliary window that kept it, follows its project after a colon.
        return storedKeys(start).map((storageKey) => ({
            storageKey,
            projectId: storageKey.slice(start.length).split(':')[0]!,
            raw: browserStorage()?.getItem(storageKey) ?? ''
        }));
    }).filter((kept) => projectId === undefined || kept.projectId === projectId);
}

/* Whether the project on screen holds edits that leaving it does not save. */
function screenIsStuck(): boolean {
    const offline = windowWorkspace()?.connection.transport.status !== 'open';
    const files = [useProject.getState(), ...[...defaultDrawings.live(), ...defaultDiagrams.live()].map(([, store]) => store.getState())];

    return files.some(({ conflict, dirty, error }) => conflict !== null || (dirty && (offline || error !== null)));
}

/* A project out of the list, as after Remove from Recent on a machine that is away, is still named by the document it kept. */
function nameOf(endpointId: string, projectId: string, edits: readonly KeptEdits[]): string {
    const row = useProjectList.getState().projects.find((entry) => entry.endpointId === endpointId && entry.summary.projectId === projectId);

    if (row !== undefined) {
        return row.summary.name;
    }

    for (const { raw } of edits.filter((kept) => kept.projectId === projectId)) {
        const kept = KeptNameSchema.safeParse(parsed(raw));

        if (kept.success) {
            return kept.data.document.name;
        }
    }

    return i18next.t('shell:unsavedWork.unlisted');
}

function projectsWithEdits(endpointId: string, edits: readonly KeptEdits[], projectId?: string): string[] {
    const { current, currentEndpointId } = useProject.getState();
    const ids = new Set(edits.map((kept) => kept.projectId));

    if (current !== null && currentEndpointId === endpointId && (projectId ?? current.projectId) === current.projectId && screenIsStuck()) {
        ids.add(current.projectId);
    }

    return [...ids].map((id) => nameOf(endpointId, id, edits));
}

/* What is not saved in a project, or in every project on the machine, and would go with it; null when everything is saved. */
export function unsavedWork(endpointId: string, projectId?: string): UnsavedWork | null {
    const texts = textDrafts.unsavedTexts(endpointId, projectId);
    const edits = keptEdits(endpointId, projectId);
    const all = [
        ...[...new Set(texts.map((text) => text.path))].map(basenameOf),
        ...projectsWithEdits(endpointId, edits, projectId).map((name) => i18next.t('shell:unsavedWork.project', { name }))
    ];

    if (all.length === 0) {
        return null;
    }

    const more = all.length - NAMED;
    const named = all.slice(0, NAMED).join(', ');

    const names = more > 0 ? i18next.t('shell:unsavedWork.more', { names: named, count: more }) : named;

    return { line: i18next.t('shell:unsavedWork.lost', { names }), texts, edits };
}

/* Drops the copies a person agreed to lose, each only while it is still the one that was named. Text of files is dropped by `textDrafts`. */
export function dropKeptEdits(edits: readonly KeptEdits[]): void {
    const storage = browserStorage();

    for (const { storageKey, raw } of edits) {
        if (storage?.getItem(storageKey) === raw) {
            storage.removeItem(storageKey);
        }
    }
}
