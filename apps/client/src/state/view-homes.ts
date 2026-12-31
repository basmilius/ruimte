/*
 * A view of a project stands in one window at a time. The grid asks here before it puts a view in a
 * cell, and `view-windows` answers, so the grid imports nothing of the windows.
 */
interface ViewHomes {
    elsewhere(viewId: string): boolean;

    /* A person asked here for a view another window has, so that window comes to the front with it. */
    reach(viewId: string): void;

    /* A person deletes a view here. True when another window does it, since this one goes with the view. */
    handDeletion?(viewId: string): boolean;

    /* Asked before these views close. Null when the window stays, else whether the person lets it go with them. */
    closeLast?(viewIds: readonly string[]): Promise<boolean> | null;
}

const ALL_HERE: ViewHomes = { elsewhere: () => false, reach: () => undefined };

let homes = ALL_HERE;

/* Null is a page without other windows, where every view is its own. */
export function provideViewHomes(next: ViewHomes | null): void {
    homes = next ?? ALL_HERE;
}

export function isElsewhere(viewId: string): boolean {
    return homes.elsewhere(viewId);
}

export function reachElsewhere(viewId: string): void {
    homes.reach(viewId);
}

export function closeLastHere(viewIds: readonly string[]): Promise<boolean> | null {
    return homes.closeLast?.(viewIds) ?? null;
}

export function handDeletionElsewhere(viewId: string): boolean {
    return homes.handDeletion?.(viewId) ?? false;
}
