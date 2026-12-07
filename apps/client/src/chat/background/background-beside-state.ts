import type { ChatThreadBackgroundTask as ChatBackgroundTask } from '@adecore/agents-react/chat';
import { create } from 'zustand';

const NONE: readonly ChatBackgroundTask[] = [];

/*
 * The background commands a person put beside a chat node, by the machine, the view and the node (`besideKey`): this
 * window's alone, in memory and never in the project, like the workflow's choices. Each keeps the task as it was when
 * it was put there, so its card still reads it once the command left the chat's list.
 */
const useBackgroundBesideStore = create<{ byKey: Readonly<Record<string, readonly ChatBackgroundTask[]>> }>(() => ({ byKey: {} }));

export function useBackgroundBeside(key: string): readonly ChatBackgroundTask[] {
    return useBackgroundBesideStore((s) => s.byKey[key] ?? NONE);
}

export function showBackgroundBeside(key: string, task: ChatBackgroundTask): void {
    useBackgroundBesideStore.setState((s) => {
        const tasks = s.byKey[key] ?? NONE;

        return tasks.some((shown) => shown.id === task.id) ? s : { byKey: { ...s.byKey, [key]: [...tasks, task] } };
    });
}

export function hideBackgroundBeside(key: string, taskId: string): void {
    useBackgroundBesideStore.setState((s) => {
        const tasks = (s.byKey[key] ?? NONE).filter((shown) => shown.id !== taskId);

        if (tasks.length > 0) {
            return { byKey: { ...s.byKey, [key]: tasks } };
        }

        const { [key]: _gone, ...rest } = s.byKey;

        return { byKey: rest };
    });
}

export function forgetBackgroundBeside(matches: (key: string) => boolean): void {
    useBackgroundBesideStore.setState((s) => {
        const kept = Object.entries(s.byKey).filter(([key]) => !matches(key));

        return kept.length === Object.keys(s.byKey).length ? s : { byKey: Object.fromEntries(kept) };
    });
}
