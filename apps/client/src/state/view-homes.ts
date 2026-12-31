/*
 * A view of a project stands in one window at a time. The grid asks here before it puts a view in a
 * cell, and `view-windows` answers, so the grid imports nothing of the windows.
 */
interface ViewHomes {
    elsewhere(viewId: string): boolean;

    /* A person asked here for a view another window has, so that window comes to the front with it. `nodeId` may be a chat of a design in the view, which then shows that chat. */
    reach(viewId: string, nodeId?: string): void;

    /* A person deletes a view here. True when another window does it, since this one goes with the view. */
    handDeletion?(viewId: string): boolean;

    /* Closes these views with `close`, and asks first when this window goes with them. False when a person kept one. */
    closeLast?(viewIds: readonly string[], close: () => Promise<boolean>): Promise<boolean>;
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

export function reachElsewhere(viewId: string, nodeId?: string): void {
    homes.reach(viewId, nodeId);
}

export function closeLastHere(viewIds: readonly string[], close: () => Promise<boolean>): Promise<boolean> {
    return homes.closeLast?.(viewIds, close) ?? close();
}

export function handDeletionElsewhere(viewId: string): boolean {
    return homes.handDeletion?.(viewId) ?? false;
}
