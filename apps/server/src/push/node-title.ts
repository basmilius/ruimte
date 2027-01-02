export interface ShownAboveDeps {
    shows(id: string): boolean;
    /* The chat or routine that opened a hidden agent; undefined for every other id. */
    openedBy(id: string): string | undefined;
}

export interface NodeTitleDeps extends ShownAboveDeps {
    titleFor(id: string): string | null;
}

/* The first chat above a hidden agent that a person finds in the project, null when there is none. */
export function shownAbove({ shows, openedBy }: ShownAboveDeps, nodeId: string): string | null {
    const seen = new Set([nodeId]);
    let opener = openedBy(nodeId);

    while (opener !== undefined && !seen.has(opener)) {
        if (shows(opener)) {
            return opener;
        }

        seen.add(opener);
        opener = openedBy(opener);
    }

    return null;
}

/*
 * The name a push gives a node. A hidden agent is answered from the first chat above it a person
 * finds in the project, so its name says which one: "<agent> in <chat>".
 */
export function pushNodeTitle(deps: NodeTitleDeps, nodeId: string): string | null {
    const title = deps.titleFor(nodeId);

    if (title === null || deps.shows(nodeId)) {
        return title;
    }

    const opener = shownAbove(deps, nodeId);
    const openerTitle = opener === null ? null : deps.titleFor(opener);

    return openerTitle === null ? title : `${title} in ${openerTitle}`;
}
