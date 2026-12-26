import { isExternalActor } from '@ruimte/contracts';
import { bearerToken } from '../agents/bearer.ts';
import { isPathSegment } from '../disk/path-segment.ts';

/*
 * The session or chat the request's bearer token speaks for; null for a missing or unknown token, and for a
 * node whose id, picked by a project file, could not name one folder under the machine's home.
 */
export function callerOf(request: Request, targetForToken: (token: string) => string | null): string | null {
    const token = bearerToken(request);
    const id = token === null ? null : targetForToken(token);

    return id !== null && isPathSegment(id) && !isExternalActor(id) ? id : null;
}
