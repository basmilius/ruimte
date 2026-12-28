import { storedIdLists, storedJson, stringList, type KeyValueStorage, type StoredValue } from '@/state/stored-json';

function deletedViews(endpointId: string, projectId: string): StoredValue<string[], readonly string[]> {
    return storedJson(`ruimte.deletedViews.${JSON.stringify([endpointId, projectId])}`, stringList);
}

/* What each auxiliary window of the project deleted, by the window's id. */
function auxDeletedViews(endpointId: string, projectId: string): StoredValue<Record<string, string[]>> {
    return storedIdLists(`ruimte.deletedAuxViews.${JSON.stringify([endpointId, projectId])}`);
}

/*
 * The views a person deleted from a project whose deletion may not have reached its file yet: still
 * waiting on the undo, or purged by a save that has not landed. A page can go before either ends,
 * and the next open finishes the deletion from here. Each window has a list of its own, since the
 * deletions of another window that is still open can be undone there. `aux` is null for the window
 * that has the project.
 */
export function readDeletedViews(endpointId: string, projectId: string, aux: string | null, storage?: KeyValueStorage | null): string[] {
    if (aux !== null) {
        return auxDeletedViews(endpointId, projectId).read(storage)?.[aux] ?? [];
    }
    return deletedViews(endpointId, projectId).read(storage) ?? [];
}

export function writeDeletedViews(
    endpointId: string,
    projectId: string,
    aux: string | null,
    viewIds: readonly string[],
    storage?: KeyValueStorage | null
): void {
    if (aux !== null) {
        const { [aux]: _before, ...others } = auxDeletedViews(endpointId, projectId).read(storage) ?? {};
        writeAuxDeletedViews(endpointId, projectId, viewIds.length === 0 ? others : { ...others, [aux]: [...viewIds] }, storage);
        return;
    }
    if (viewIds.length === 0) {
        deletedViews(endpointId, projectId).remove(storage);
        return;
    }
    deletedViews(endpointId, projectId).write(viewIds, storage);
}

/* The auxiliary windows not in `alive` that left deletions behind, which another window has to finish. */
export function goneAuxWithDeletions(endpointId: string, projectId: string, alive: readonly string[], storage?: KeyValueStorage | null): string[] {
    return Object.keys(auxDeletedViews(endpointId, projectId).read(storage) ?? {}).filter((aux) => !alive.includes(aux));
}

function writeAuxDeletedViews(endpointId: string, projectId: string, lists: Record<string, string[]>, storage?: KeyValueStorage | null): void {
    if (Object.keys(lists).length === 0) {
        auxDeletedViews(endpointId, projectId).remove(storage);
        return;
    }
    auxDeletedViews(endpointId, projectId).write(lists, storage);
}
