import i18next from 'i18next';
import { basenameOf } from '@/paths/file-path';
import { defaultDiagrams } from '@/state/diagram';
import { defaultDrawings } from '@/state/drawing';
import { endpointKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { useProjectList } from '@/state/project-list';
import { browserStorage, storedKeys } from '@/state/stored-json';
import { textDrafts } from '@/state/text-drafts';
import { windowWorkspace } from '@/workspace/window';

const NAMED = 3;

/* Where `project-draft.ts` and `file-editor-client.ts` keep edits the machine did not take, each followed by the project. */
const KEPT_EDITS = ['ruimte.projectDraft.', 'ruimte.fileDraft.'];

function keptEdits(endpointId: string, projectId?: string): { name: string; projectId: string }[] {
    return KEPT_EDITS.flatMap((prefix) => {
        const start = `${prefix}${endpointKey(endpointId, '')}`;

        // A view follows its project after a colon.
        return storedKeys(start).map((name) => ({ name, projectId: name.slice(start.length).split(':')[0]! }));
    }).filter((kept) => projectId === undefined || kept.projectId === projectId);
}

/* Whether the project on screen holds edits that leaving it does not save. */
function screenIsStuck(): boolean {
    const offline = windowWorkspace()?.connection.transport.status !== 'open';
    const files = [useProject.getState(), ...[...defaultDrawings.live(), ...defaultDiagrams.live()].map(([, store]) => store.getState())];

    return files.some(({ conflict, dirty, error }) => conflict !== null || (dirty && (offline || error !== null)));
}

function projectsWithEdits(endpointId: string, projectId?: string): string[] {
    const { current, currentEndpointId } = useProject.getState();
    const ids = new Set(keptEdits(endpointId, projectId).map((kept) => kept.projectId));

    if (current !== null && currentEndpointId === endpointId && (projectId ?? current.projectId) === current.projectId && screenIsStuck()) {
        ids.add(current.projectId);
    }

    // Edits of a project that is not on the machine any more have nothing left to be lost from.
    return useProjectList
        .getState()
        .projects.filter((row) => row.endpointId === endpointId && ids.has(row.summary.projectId))
        .map((row) => row.summary.name);
}

/* Names what is not saved in a project, or in every project on the machine, and would go with it; null when nothing is. */
export function unsavedLine(endpointId: string, projectId?: string): string | null {
    const all = [
        ...textDrafts.unsavedPaths(endpointId, projectId).map(basenameOf),
        ...projectsWithEdits(endpointId, projectId).map((name) => i18next.t('shell:unsavedWork.project', { name }))
    ];

    if (all.length === 0) {
        return null;
    }

    const more = all.length - NAMED;
    const named = all.slice(0, NAMED).join(', ');

    return i18next.t('shell:unsavedWork.lost', { names: more > 0 ? i18next.t('shell:unsavedWork.more', { names: named, count: more }) : named });
}

/* Drops the edits a person agreed to lose; the text of files is dropped by `textDrafts`. */
export function dropKeptEdits(endpointId: string, projectId?: string): void {
    keptEdits(endpointId, projectId).forEach(({ name }) => browserStorage()?.removeItem(name));
}
