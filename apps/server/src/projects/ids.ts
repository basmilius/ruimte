import { randomBytes } from 'node:crypto';
import { idsInViews, type ProjectContent } from '@ruimte/contracts';

/* An id in the shape the client's `nextId` gives: a prefix, a dash, eight base-36 characters. */
export function freshId(prefix: string): string {
    return `${prefix}-${Array.from(randomBytes(8), (byte) => (byte % 36).toString(36)).join('')}`;
}

/* A fresh id the project does not use. `also` is what the same mutation already handed out and has not
   written down yet. Every id the project uses is taken, a later chat of a design too, since a node id
   is also a session id. */
export function newId(prefix: string, content: ProjectContent, also: readonly string[] = []): string {
    const taken = idsInViews(content.views);
    for (const id of also) {
        taken.add(id);
    }
    for (;;) {
        const id = freshId(prefix);
        if (!taken.has(id)) {
            return id;
        }
    }
}
