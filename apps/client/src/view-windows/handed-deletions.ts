import { z } from 'zod';
import { followOtherWindows } from '@/state/other-windows';
import { storedJson } from '@/state/stored-json';

const HANDED_DELETIONS_KEY = 'ruimte.handedDeletions';

/* The last view of an auxiliary window, which a person deleted there, and the id of that window. */
export interface HandedDeletion {
    viewId: string;
    aux: string;
}

/*
 * By project key. It goes over the storage and not as a message, because the window that has the
 * project may be closed, still loading or on another project, and the window that asks is gone by then.
 */
const stored = storedJson<Record<string, HandedDeletion[]>>(
    HANDED_DELETIONS_KEY,
    z.record(z.string(), z.array(z.object({ viewId: z.string(), aux: z.string() })))
);

export function readHandedDeletions(project: string): HandedDeletion[] {
    return stored.read()?.[project] ?? [];
}

function write(project: string, deletions: HandedDeletion[]): void {
    const { [project]: _before, ...others } = stored.read() ?? {};
    stored.write(deletions.length === 0 ? others : { ...others, [project]: deletions });
}

export function addHandedDeletion(project: string, deletion: HandedDeletion): void {
    write(project, [...readHandedDeletions(project), deletion]);
}

export function dropHandedDeletion(project: string, viewId: string): void {
    write(
        project,
        readHandedDeletions(project).filter((deletion) => deletion.viewId !== viewId)
    );
}

export function followHandedDeletions(reread: () => void): () => void {
    return followOtherWindows(HANDED_DELETIONS_KEY, reread);
}
