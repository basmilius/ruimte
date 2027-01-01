import { create } from 'zustand';
import { currentProjectKey } from '@/state/project';

export type QueueScope = 'project' | 'all';

/* The scope stays as a person left it while the window lives; which project it opened for goes with the dialog. */
export const useAttentionQueue = create<{ projectKey: string | null; scope: QueueScope }>(() => ({ projectKey: null, scope: 'project' }));

export function setQueueScope(scope: QueueScope): void {
    useAttentionQueue.setState({ scope });
}

export function openAttentionQueue(): void {
    const projectKey = currentProjectKey();

    if (projectKey !== null) {
        useAttentionQueue.setState({ projectKey });
    }
}

export function closeAttentionQueue(): void {
    useAttentionQueue.setState({ projectKey: null });
}
