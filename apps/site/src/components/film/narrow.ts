import { createContext, useContext } from 'react';

export const NarrowContext = createContext(false);

/** Whether a scene shows only its `crop`, for one that lays that part out differently. */
export function useNarrow(): boolean {
    return useContext(NarrowContext);
}
