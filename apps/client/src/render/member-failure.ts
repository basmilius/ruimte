import type { ExtensionErrorCode } from '@ruimte/contracts';
import { createContext, useContext, useLayoutEffect } from 'react';

/* Which failures inside a member of a scene are the member's alone, and how a piece of it hands one over (`member.tsx`). */

const OMITTED_CODES: ReadonlySet<ExtensionErrorCode> = new Set(['unavailable', 'not-found', 'outside-project', 'refused', 'limit', 'failed']);

/* Marks a member drawn as its frame alone, with the code of why; the stage never counts it as a failure. */
export const RENDER_OMITTED = 'data-render-omitted';

/* No path or message of the failure: a message may name a folder of this computer, which an export never carries. */
export const OMITTED_TEXT: Partial<Record<ExtensionErrorCode, string>> = {
    unavailable: 'Cannot be drawn in an export',
    'not-found': 'Not found',
    'outside-project': 'Outside the project',
    refused: 'Cannot be drawn in an export',
    limit: 'Too large to be drawn in an export'
};

export function omitsMember(code: ExtensionErrorCode): boolean {
    return OMITTED_CODES.has(code);
}

export const MemberContext = createContext<((code: ExtensionErrorCode) => void) | null>(null);

/*
 * Whether a failure inside a member is the member's alone: if so it is handed to the member, which draws its frame
 * instead, before the stage reads it, since a layout effect lands in the same commit.
 */
export function useMemberOmits(code: ExtensionErrorCode | null): boolean {
    const omit = useContext(MemberContext);
    const omitted = omit !== null && code !== null && omitsMember(code);

    useLayoutEffect(() => {
        if (omitted) {
            omit(code);
        }
    }, [omit, omitted, code]);

    return omitted;
}
