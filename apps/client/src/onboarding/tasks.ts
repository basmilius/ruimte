import { accountsOfKind, type AccountEntry } from '@adecore/agents-react/providers';
import type { AgentIntegrationsSummary, FromMachine, ProviderAccounts, ProviderInfo } from '@ruimte/contracts';
import i18next from 'i18next';
import type { ComputerSetupPhase } from '@/computer/setup';
import { pendingReview } from '@/controllers/agent-integrations';

export type OnboardingTask = 'intro' | 'providers' | 'integrations' | 'computer';

export type OnboardingPlace = OnboardingTask | 'done';

const ORDER: readonly OnboardingTask[] = ['intro', 'providers', 'integrations', 'computer'];

/* Whether Ruimte may change the settings of the CLIs: nothing to ask, still to be answered, or answered. */
export type IntegrationsPhase = 'none' | 'asks' | 'answered';

export interface CliRow {
    provider: ProviderInfo;
    /* Whether the CLI has a login of its own, which is also the only way Ruimte can tell who is logged in. */
    canLogIn: boolean;
    loggedIn: AccountEntry | null;
    /* The account a Log in starts: the default one, unless that one is turned off. */
    loginAccount: AccountEntry | null;
}

export interface OnboardingFacts {
    introSeen: boolean;
    loggedIn: readonly string[];
    notLoggedIn: readonly string[];
    integrations: IntegrationsPhase;
    computer: ComputerSetupPhase;
}

/*
 * Providers with no CLI to install or log in to. Not read from `capabilities.terminal`: an agent from
 * the ACP registry has no terminal either, and is still a CLI a person installs.
 */
const NOT_CLIS: ReadonlySet<string> = new Set(['nanogpt', 'anthropic-claude-api']);

function isCli(provider: ProviderInfo): boolean {
    return !NOT_CLIS.has(provider.kind);
}

export function cliRowsOf(providers: readonly ProviderInfo[], accounts: ProviderAccounts | null): CliRow[] {
    return providers
        .filter((provider) => provider.installed && isCli(provider))
        .map((provider) => {
            const entries = accountsOfKind(accounts, provider.kind);
            const canLogIn = accounts?.loginCommands?.[provider.kind] !== undefined;
            return {
                provider,
                canLogIn,
                loggedIn: canLogIn ? (entries.find((entry) => entry.status?.state === 'ready') ?? null) : null,
                loginAccount: entries.find((entry) => entry.account.enabled !== false) ?? null
            };
        });
}

export function missingClisOf(providers: readonly ProviderInfo[]): ProviderInfo[] {
    return providers.filter((provider) => !provider.installed && isCli(provider));
}

export function integrationsPhaseOf(summary: FromMachine<AgentIntegrationsSummary> | null): IntegrationsPhase {
    if (summary === null || summary.fixed || summary.providers.length === 0) {
        return 'none';
    }

    return pendingReview(summary) ? 'asks' : 'answered';
}

export function factsOf(introSeen: boolean, rows: readonly CliRow[], integrations: IntegrationsPhase, computer: ComputerSetupPhase): OnboardingFacts {
    return {
        introSeen,
        loggedIn: rows.filter((row) => row.loggedIn !== null).map((row) => row.provider.name),
        notLoggedIn: rows.filter((row) => row.canLogIn && row.loggedIn === null).map((row) => row.provider.name),
        integrations,
        computer
    };
}

/*
 * The settings of the CLIs only where there is one to ask about, and computer use only where it can be: a Mac with
 * the helper app, which a Linux machine or a daemon from npm lacks.
 */
export function tasksOf({ integrations, computer }: Pick<OnboardingFacts, 'integrations' | 'computer'>): OnboardingTask[] {
    return ORDER.filter((task) => {
        switch (task) {
            case 'integrations':
                return integrations !== 'none';
            case 'computer':
                return computer !== 'unsupported' && computer !== 'unavailable';
            default:
                return true;
        }
    });
}

export function isDone(task: OnboardingTask, facts: OnboardingFacts): boolean {
    switch (task) {
        case 'intro':
            return facts.introSeen;
        case 'providers':
            return facts.loggedIn.length > 0;
        case 'integrations':
            return facts.integrations === 'answered';
        case 'computer':
            return facts.computer === 'ready';
    }
}

export function doneCount(tasks: readonly OnboardingTask[], facts: OnboardingFacts): number {
    return tasks.filter((task) => isDone(task, facts)).length;
}

export function firstPlace(tasks: readonly OnboardingTask[], facts: OnboardingFacts): OnboardingPlace {
    return tasks.find((task) => !isDone(task, facts)) ?? 'done';
}

/* The next task to do. One the person already went past is not offered again, or two tasks left undone would lead to each other forever. */
export function placeAfter(
    tasks: readonly OnboardingTask[],
    current: OnboardingTask,
    facts: OnboardingFacts,
    passed: ReadonlySet<OnboardingTask>
): OnboardingPlace {
    const index = tasks.indexOf(current);
    const others = [...tasks.slice(index + 1), ...tasks.slice(0, Math.max(0, index))];
    return others.find((task) => !isDone(task, facts) && !passed.has(task)) ?? 'done';
}

function t(key: string, values?: Record<string, unknown>): string {
    return i18next.t(`onboarding:${key}`, values ?? {});
}

export function joinNames(names: readonly string[]): string {
    return names.length <= 1 ? (names[0] ?? '') : t('list', { rest: names.slice(0, -1).join(', '), last: names.at(-1) });
}

export function taskLine(task: OnboardingTask, facts: OnboardingFacts): string {
    if (!isDone(task, facts)) {
        return t(`tasks.${task}.sub`);
    }
    return task === 'providers' ? t('tasks.providers.done', { clis: joinNames(facts.loggedIn) }) : t(`tasks.${task}.done`);
}

export function summaryOf(tasks: readonly OnboardingTask[], facts: OnboardingFacts): string {
    const offersComputer = tasks.includes('computer');
    const computerOn = offersComputer && facts.computer === 'ready';
    const loggedIn = { clis: joinNames(facts.loggedIn), count: facts.loggedIn.length };
    const sentences: string[] = [];
    if (facts.loggedIn.length > 0) {
        sentences.push(t(computerOn ? 'done.summary.loggedInAndComputer' : 'done.summary.loggedIn', loggedIn));
    } else if (computerOn) {
        sentences.push(t('done.summary.computer'));
    }
    if (facts.notLoggedIn.length > 0) {
        sentences.push(t('done.summary.logInLater', { clis: joinNames(facts.notLoggedIn) }));
    } else if (facts.loggedIn.length === 0) {
        sentences.push(t('done.summary.noProvider'));
    }
    if (offersComputer && !computerOn) {
        sentences.push(t('done.summary.computerLater'));
    }
    return sentences.join(' ');
}
