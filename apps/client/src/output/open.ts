import { create } from 'zustand';
import { useUi } from '@/state/ui';

/* A project the panel is asked to show, taken by the panel when it draws; null once taken. */
export const useOutputRequest = create<{ project: { projectId: string } | null }>(() => ({ project: null }));

export function showProjectOutput(projectId: string): void {
    useOutputRequest.setState({ project: { projectId } });
    useUi.getState().setPanel({ open: true, kind: 'output' });
}
