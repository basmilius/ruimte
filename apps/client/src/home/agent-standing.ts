import { accountsOfKind } from '@adecore/agents-react/providers';
import { useProviderAccountsStore, useProvidersStore, type ProvidersRow } from '@adecore/agents-react/state';
import type { ProviderAccounts } from '@ruimte/contracts';

/* Whether a machine has an agent to ask: none installed, none a person is logged in to, or one that may answer. */
export type AgentStanding = 'missing' | 'signed-out' | 'ready';

/* `ready` as long as the machine did not say otherwise, since only its own word may keep a person from asking. */
export function agentStandingOf(providers: Pick<ProvidersRow, 'providers'> | undefined, accounts: ProviderAccounts | null): AgentStanding {
    // A machine lists the agents it does not have as well, so an empty list says nothing.
    if (providers === undefined || providers.providers.length === 0) {
        return 'ready';
    }

    const installed = providers.providers.filter((provider) => provider.installed);

    if (installed.length === 0) {
        return 'missing';
    }

    const signedOut = installed.every((provider) => {
        const entries = accountsOfKind(accounts, provider.kind).filter((entry) => entry.account.enabled !== false);

        return entries.length > 0 && entries.every((entry) => entry.status?.state === 'signed-out');
    });

    return signedOut ? 'signed-out' : 'ready';
}

export function useAgentStanding(endpointId: string): AgentStanding {
    const providers = useProvidersStore((state) => state.byScope[endpointId]);
    const accounts = useProviderAccountsStore((state) => state.byScope[endpointId]?.accounts ?? null);

    return agentStandingOf(providers, accounts);
}
