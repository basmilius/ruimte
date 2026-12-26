import { create } from 'zustand';
import { currentProjectKey } from '@/state/project';

export const useAttentionQueue = create<{ projectKey: string | null }>(() => ({ projectKey: null }));

export function openAttentionQueue(): void {
    const projectKey = currentProjectKey();

    if (projectKey !== null) {
        useAttentionQueue.setState({ projectKey });
    }
}

export function closeAttentionQueue(): void {
    useAttentionQueue.setState({ projectKey: null });
}
