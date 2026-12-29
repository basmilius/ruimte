import { create } from 'zustand';

type Open = () => void;

interface AgentTreesStore {
    /* Per chat, by endpoint key, how to open the agents at each pill on screen; a chat may stand in two places. */
    byChat: Readonly<Record<string, readonly Open[]>>;
}

export const useAgentTrees = create<AgentTreesStore>(() => ({ byChat: {} }));

/* A pill that is on screen, until what this returns is called. */
export function registerAgentTree(key: string, open: Open): () => void {
    useAgentTrees.setState(({ byChat }) => ({ byChat: { ...byChat, [key]: [...(byChat[key] ?? []), open] } }));

    return () =>
        useAgentTrees.setState(({ byChat }) => {
            const { [key]: opens = [], ...rest } = byChat;
            const left = opens.filter((candidate) => candidate !== open);

            return { byChat: left.length === 0 ? rest : { ...rest, [key]: left } };
        });
}

/* Whether the chat has agents to show, which is when its pill is over the composer. */
export function hasAgentTree(key: string | null): boolean {
    return key !== null && useAgentTrees.getState().byChat[key] !== undefined;
}

export function openAgentTree(key: string): void {
    useAgentTrees.getState().byChat[key]?.at(-1)?.();
}
