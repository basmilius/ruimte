import { useMemo } from 'react';
import { shallow } from 'zustand/shallow';
import { useComputer } from '@/computer/computer';
import { cardPromptsOf, delegatedCardPromptsOf, type AgentCards } from '@/prompts/card-prompts';
import type { RuimtePrompt } from '@/prompts/ruimte-prompts';
import { useProposals } from '@/proposals/proposals';
import { useSecrets } from '@/secrets/secrets';
import { useBrowserRunApprovals } from '@/state/browser-runs';
import { delegatesOf } from '@/state/delegation';
import { placedIds } from '@/state/hidden-agents';
import { useLaunchApprovals } from '@/state/launch-approvals';
import { useMergeProposals } from '@/state/merge-proposals';
import { useTasks } from '@/state/tasks';
import { useTunnelProposals } from '@/state/tunnel-proposals';
import { useViewNodes } from '@/state/view-nodes';

/* The cards the machine raised for a chat and for the agents it delegated to, which its composer shows. */
export function useCardPrompts(endpointId: string, chatId: string): readonly RuimtePrompt[] {
    const computer = useComputer((state) => state.approvals);
    const browserRuns = useBrowserRunApprovals((state) => state.proposals);
    const secrets = useSecrets((state) => state.proposals);
    const proposals = useProposals((state) => state.proposals);
    const tunnels = useTunnelProposals((state) => state.proposals);
    const merges = useMergeProposals((state) => state.proposals);
    const launches = useLaunchApprovals((state) => state.proposals);
    const tasks = useTasks((state) => state.byEndpoint);
    const placed = useViewNodes(placedIds, shallow);

    // Kept by hand: the host calls this from an object literal, which the React Compiler leaves as written.
    return useMemo(() => {
        const cardsOn = (machine: string): AgentCards => ({
            computer: computer[machine] ?? [],
            browserRuns: browserRuns[machine] ?? [],
            secrets: secrets[machine] ?? [],
            proposals: proposals[machine] ?? [],
            tunnelProposals: tunnels[machine] ?? [],
            mergeProposals: merges[machine] ?? [],
            launchApprovals: launches[machine] ?? []
        });

        return [
            ...cardPromptsOf(endpointId, chatId, cardsOn(endpointId)),
            ...delegatedCardPromptsOf(endpointId, delegatesOf(chatId, tasks, endpointId, new Set(placed)), cardsOn)
        ];
    }, [computer, browserRuns, secrets, proposals, tunnels, merges, launches, tasks, placed, endpointId, chatId]);
}
