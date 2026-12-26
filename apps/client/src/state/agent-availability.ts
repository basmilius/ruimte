import { inPickerOrder, type AgentKind, type ProviderInfo } from '@ruimte/contracts';

// The two kinds of node an agent CLI can live in; every menu offers a provider under one of them.
export type AgentTarget = 'chat' | 'terminal';

export function availableAgents(providers: readonly ProviderInfo[], target: AgentTarget): ProviderInfo[] {
    return inPickerOrder(providers.filter((provider) => provider.installed && provider.capabilities[target]));
}

/* The CLI something new starts on before a person picks one: the one they prefer where it is offered, else the first. */
export function startingAgent(offered: readonly ProviderInfo[], preferred: AgentKind | null): AgentKind | null {
    return (offered.find((entry) => entry.kind === preferred) ?? offered[0])?.kind ?? null;
}

export interface AgentSession {
    resume?: string;
    cwd?: string;
    account?: string;
}
