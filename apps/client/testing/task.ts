import type { Task } from '@ruimte/contracts';

/* A task the chat `lead` gave its child `helper`, still open and called what its id is. */
export function taskOf(id: string, patch: Partial<Task> = {}): Task {
    return {
        id,
        projectId: 'project',
        parentId: 'lead',
        childId: 'helper',
        title: id,
        prompt: id,
        status: 'open',
        result: null,
        createdAt: 1,
        settledAt: null,
        wake: 'pending',
        ...patch
    };
}
