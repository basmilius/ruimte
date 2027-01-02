import { create } from 'zustand';

export type HomePanelKind = 'output' | 'routines';

interface HomePanel {
    open: boolean;
    /* Which panel it shows; it survives a close, so the slide shut still has its contents. */
    kind: HomePanelKind;
    /* Null until a person drags it. */
    width: number | null;
}

/* The one panel beside Home, apart from that of a project, which the project remembers for itself. */
export const useHomePanel = create<HomePanel>(() => ({ open: false, kind: 'output', width: null }));

export function toggleHomePanel(kind: HomePanelKind): void {
    useHomePanel.setState((state) => ({ open: !(state.open && state.kind === kind), kind }));
}
