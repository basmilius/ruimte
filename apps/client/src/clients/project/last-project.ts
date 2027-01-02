import { LOCAL_ENDPOINT_ID } from '@/state/endpoints';
import { browserStorage, storedText, type KeyValueStorage } from '@/state/stored-json';

const LAST_PROJECT_KEY = 'ruimte.lastProject';

/* The last project the window had open, which is what a cold start opens again. */
interface LastProject {
    endpointId: string;
    projectId: string;
}

function isLastProject(value: unknown): value is LastProject {
    return (
        typeof value === 'object' &&
        value !== null &&
        typeof (value as LastProject).endpointId === 'string' &&
        typeof (value as LastProject).projectId === 'string'
    );
}

/*
 * Two older shapes are read as well: a record that also kept a project per machine, whose `last` is
 * still the answer, and the bare project id this key held before a client knew more than one daemon,
 * which can only have been this machine's. A record with a project per machine and no `last` says
 * nothing about which of them was on screen, so it opens nothing.
 */
export function readLastProject(storage: KeyValueStorage | null): LastProject | null {
    const raw = storage?.getItem(LAST_PROJECT_KEY) ?? null;
    if (raw === null) {
        return null;
    }
    try {
        const parsed = JSON.parse(raw) as unknown;
        if (typeof parsed === 'object' && parsed !== null) {
            const last = (parsed as { last?: unknown }).last;
            return isLastProject(last) ? { endpointId: last.endpointId, projectId: last.projectId } : null;
        }
    } catch {
        // A bare project id, written before this key was a record.
    }
    return raw === '' ? null : { endpointId: LOCAL_ENDPOINT_ID, projectId: raw };
}

function write(storage: KeyValueStorage | null, last: LastProject | null): void {
    // A full storage must not stop the open or the close this is part of.
    storedText(LAST_PROJECT_KEY).write(JSON.stringify({ last }), storage);
}

/* The project the window has open now; null once that project on that machine is closed. */
export function rememberProject(endpointId: string, projectId: string | null, storage: KeyValueStorage | null = browserStorage()): void {
    if (projectId !== null) {
        write(storage, { endpointId, projectId });
        return;
    }
    if (readLastProject(storage)?.endpointId === endpointId) {
        write(storage, null);
    }
}
