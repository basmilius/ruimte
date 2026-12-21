import { create } from 'zustand';
import type { CaptureAim, CaptureKind } from '@/capture/types';
import { useSettings } from '@/state/settings';

interface PickerState {
    open: boolean;
    kind: CaptureKind;

    /* What a shortcut already chose, such as the node whose menu opened the picker; null points with the mouse. */
    preset: CaptureAim | null;

    show(kind: CaptureKind | null, preset: CaptureAim | null): void;
    setKind(kind: CaptureKind): void;
    close(): void;
}

/* What the picker opens on when nothing named a kind: the one a person set, or the last one they took. */
function usualKind(): CaptureKind {
    const { captureOpensOn, captureLastKind } = useSettings.getState();

    return captureOpensOn === 'last' ? captureLastKind : captureOpensOn;
}

/* The picker of this window. */
export const useCapturePicker = create<PickerState>((set) => ({
    open: false,
    kind: 'video',
    preset: null,
    show: (kind, preset) => set({ open: true, kind: kind ?? usualKind(), preset }),
    setKind: (kind) => set({ kind }),
    close: () => set({ open: false, preset: null })
}));

export function openCapturePicker(kind: CaptureKind | null = null, preset: CaptureAim | null = null): void {
    useCapturePicker.getState().show(kind, preset);
}
