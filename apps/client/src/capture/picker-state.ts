import { create } from 'zustand';
import type { CaptureAim, CaptureKind } from '@/capture/types';

interface PickerState {
    open: boolean;
    kind: CaptureKind;

    /* What a shortcut already chose, such as the node whose menu opened the picker; null points with the mouse. */
    preset: CaptureAim | null;

    show(kind: CaptureKind | null, preset: CaptureAim | null): void;
    setKind(kind: CaptureKind): void;
    close(): void;
}

/* The picker of this window. It keeps the last kind, so a person who records all day is not asked again. */
export const useCapturePicker = create<PickerState>((set) => ({
    open: false,
    kind: 'video',
    preset: null,
    show: (kind, preset) => set((state) => ({ open: true, kind: kind ?? state.kind, preset })),
    setKind: (kind) => set({ kind }),
    close: () => set({ open: false, preset: null })
}));

export function openCapturePicker(kind: CaptureKind | null = null, preset: CaptureAim | null = null): void {
    useCapturePicker.getState().show(kind, preset);
}
