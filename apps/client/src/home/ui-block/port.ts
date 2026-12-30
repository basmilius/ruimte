import type { ReactNode } from 'react';

/* What an input of a block stands at, by name. */
export type UiInputs = Record<string, unknown>;

/* Which reading of each query is on screen, by query. A host uses it to act on the rows a person saw. */
export type UiReads = Record<string, string>;

export interface UiBlockReading {
    state: 'fresh' | 'failed' | 'refused';
    value?: unknown;
    readAt: number;
    readId?: string;
    code?: string;
    reason?: string;
}

/* How a link may be drawn. The rest of what the host answered is its own and goes back to it when a person opens the link. */
export interface UiBlockLink {
    state: 'chip' | 'plain';
    label?: string;
    detail?: string;
    code?: string;
    reason?: string;
    status?: string;
}

/*
 * Everything a block asks of the app around it. The files in this folder know no other way out, so what
 * reads a source or opens a file is the caller's.
 */
export interface UiBlockPort<Link extends UiBlockLink = UiBlockLink> {
    query(name: string, inputs: UiInputs): Promise<UiBlockReading>;
    link(nodeId: string, inputs: UiInputs, reads: UiReads): Promise<Link>;
    openLink(link: Link): void;
    /* A link a person pressed could not be opened. */
    linkFailed(reason: unknown): void;
    openUrl(url: string): void;
    /* The mark of a project a row is about, or nothing where the host knows none. */
    projectMark?(projectId: string): ReactNode;
    /* `requestId` is the same on a retry of one press, which the host then answers with what the first one did. */
    choose(choiceId: string, inputs: UiInputs, reads: UiReads, requestId: string): Promise<'sent' | 'queued'>;
}
