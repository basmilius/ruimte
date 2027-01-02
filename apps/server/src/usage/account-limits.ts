import type { AgentKind, UsageLimitsProvider, UsageLimitsSnapshot } from '@ruimte/contracts';

/*
 * The plan windows of an account, or null while the machine reads none. The default account of a CLI is under the CLI's
 * kind, and so is an entry from before accounts.
 */
export function limitsOfAccount(snapshot: UsageLimitsSnapshot, kind: AgentKind, account: string = kind): UsageLimitsProvider | null {
    return snapshot.providers.find((entry) => entry.kind === kind && (entry.account?.id ?? entry.kind) === account) ?? null;
}
