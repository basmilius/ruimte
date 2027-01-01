import type { RunPage } from '@/browser-runs/run';
import { createDialogState } from '@/registry/dialog-state';
import { currentProjectKey } from '@/state/project';

type EnlargedPage = Pick<RunPage, 'id' | 'sessionId'>;

interface LargePage {
    /* The run of calls whose pages these are. */
    run: string;
    endpointId: string;
    /* The project it was opened in, the only one that draws it. */
    project: string | null;
    address: string | null;
    pages: readonly EnlargedPage[];
    /* The `pageKey` of the large one. */
    page: string;
}

/* The pages of an agent's browser, one of them large. It watches that one by itself, so it goes on when the card scrolls out of view. */
export const browserRunDialog = createDialogState<LargePage>();

const useStore = browserRunDialog.store;

export function enlargePage(large: Omit<LargePage, 'project'>): void {
    browserRunDialog.set({ ...large, project: currentProjectKey() });
}

export function pickEnlarged(page: string): void {
    const { request } = useStore.getState();

    if (request !== null) {
        browserRunDialog.set({ ...request, page });
    }
}

export function useEnlarged(run: string): boolean {
    return useStore((state) => state.request?.run === run);
}
