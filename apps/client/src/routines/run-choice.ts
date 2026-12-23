import { accountsOfKind } from '@adecore/agents-react/providers';
import { useProviderAccounts } from '@adecore/agents-react/state';
import type { AgentKind, AgentRoutine, ModelSelection, ProjectAccounts, RuntimeMode } from '@ruimte/contracts';
import { useRoutineLists } from '@/routines/routine-list';
import { useDocument } from '@/state/document';
import { useProject } from '@/state/project';

/* What a person picks in the pill of a routine; only what they touched. A null account is the default one. */
export interface RunChange {
    provider?: AgentKind;
    selection?: ModelSelection;
    mode?: RuntimeMode;
    account?: string | null;
}

/* How an agent routine runs: its stored definition, and the account this person runs it on. */
export interface RoutineRunChoice {
    routine: AgentRoutine;
    account: string | undefined;
}

export function changedRun({ routine, account }: RoutineRunChoice, change: RunChange): RoutineRunChoice {
    const { account: picked, ...fields } = change;

    return { routine: { ...routine, ...fields }, account: picked === undefined ? account : (picked ?? undefined) };
}

/*
 * What a project says of accounts. The project open here has it live; another one has it from the
 * machine's list of routines, where a machine from before that list named it says nothing.
 */
export function useRoutineAccountRule(endpointId: string, projectId: string): ProjectAccounts | null {
    const isOpen = useProject((s) => s.currentEndpointId === endpointId && s.current?.projectId === projectId);
    const own = useDocument((s) => s.accounts);

    const listed = useRoutineLists((s) => {
        const list = s.lists[endpointId];

        return list?.status === 'ready' ? list.result.accounts?.[projectId] : undefined;
    });

    return isOpen ? own : (listed ?? null);
}

export type AccountTrouble = 'gone' | 'off' | 'offInProject';

/* Why every run on this account would fail; null while it can run, names no account, or the machine did not answer yet. */
export function useAccountTrouble(provider: AgentKind, account: string | undefined, rule: ProjectAccounts | null): AccountTrouble | null {
    const accounts = useProviderAccounts((row) => row.accounts);

    if (account === undefined || accounts === null) {
        return null;
    }

    const entry = accountsOfKind(accounts, provider).find((candidate) => candidate.id === account);

    if (entry === undefined) {
        return 'gone';
    }

    if (entry.account.enabled === false) {
        return 'off';
    }

    return rule?.[provider]?.off?.includes(account) === true ? 'offInProject' : null;
}
