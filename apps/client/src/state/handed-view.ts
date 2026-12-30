import { create } from 'zustand';

export interface HandedView {
    /* `endpointKey` of the project the view is in. */
    project: string;
    /* The id of a view, or the key of an artifact's tab. */
    viewId: string;
}

interface HandedViewStore {
    /* The view another window asked for last, until this one shows it or a person goes somewhere else. */
    held: HandedView | null;
    /* The project whose auxiliary windows the shell has listed, so which views stand in one is known. */
    settled: string | null;
}

export const useHandedView = create<HandedViewStore>(() => ({ held: null, settled: null }));

export function holdHandedView(held: HandedView): void {
    useHandedView.setState({ held });
}

export function dropHandedView(): void {
    if (useHandedView.getState().held !== null) {
        useHandedView.setState({ held: null });
    }
}
