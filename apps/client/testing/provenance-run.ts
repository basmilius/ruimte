import type { ProvenanceRun } from '@ruimte/contracts';

/* A run of a Claude chat over the lines `start` to `end`, one-based and inclusive, that waits for a review. */
export function runOf(id: string, start: number, end: number, patch: Partial<ProvenanceRun> = {}): ProvenanceRun {
    return {
        id,
        chatId: 'chat-a',
        turnId: 'turn-1',
        turn: 4,
        provider: 'claude',
        at: 1_000,
        promptExcerpt: 'Add rankCandidates',
        start,
        end,
        review: 'pending',
        via: 'tool',
        ...patch
    };
}
