import { accountsOfKind, type AccountEntry } from '@adecore/agents-react/providers';
import type { AgentIntegrationsSummary, FromMachine, ProviderAccounts, ProviderInfo } from '@ruimte/contracts';
import i18next from 'i18next';
import type { ComputerSetupPhase } from '@/computer/setup';
import { askingProviders } from '@/controllers/agent-integrations';

export type OnboardingTask = 'intro' | 'providers' | 'integrations' | 'computer';

export type OnboardingPlace = OnboardingTask | 'done';

const ORDER: readonly OnboardingTask[] = ['intro', 'providers', 'integrations', 'computer'];

/* What the person went past without doing it: a task, or the question of one CLI, by its kind. */
export type Passed = ReadonlySet<string>;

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
    /* The CLIs that still ask whether Ruimte may change their settings, null where no CLI has that question. */
    integrations: readonly string[] | null;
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

export function integrationsOf(summary: FromMachine<AgentIntegrationsSummary> | null): OnboardingFacts['integrations'] {
    return summary === null || summary.fixed || summary.providers.length === 0 ? null : askingProviders(summary);
}

export function factsOf(
    introSeen: boolean,
    rows: readonly CliRow[],
    integrations: OnboardingFacts['integrations'],
    computer: ComputerSetupPhase
): OnboardingFacts {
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
                return integrations !== null;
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
            return facts.integrations?.length === 0;
        case 'computer':
            return facts.computer === 'ready';
    }
}

export function doneCount(tasks: readonly OnboardingTask[], facts: OnboardingFacts): number {
    return tasks.filter((task) => isDone(task, facts)).length;
}

/* Going past the settings of the CLIs answers for the CLIs on screen, so one found later is still asked about. */
export function passedWith(passed: Passed, task: OnboardingTask, facts: OnboardingFacts): Passed {
    return new Set([...passed, ...(task === 'integrations' ? (facts.integrations ?? []) : [task])]);
}

/* Not done and not gone past. A task gone past is not offered again, or two left undone would lead to each other forever. */
function isOpen(task: OnboardingTask, facts: OnboardingFacts, passed: Passed): boolean {
    if (task === 'integrations') {
        return facts.integrations?.some((provider) => !passed.has(provider)) === true;
    }

    return !isDone(task, facts) && !passed.has(task);
}

/* Where the list stands: on the task the person picked for as long as there is one, else on the first one open. */
export function placeOf(picked: OnboardingTask | null, facts: OnboardingFacts, passed: Passed): OnboardingPlace {
    const tasks = tasksOf(facts);

    return picked !== null && tasks.includes(picked) ? picked : (tasks.find((task) => isOpen(task, facts, passed)) ?? 'done');
}

/* The next task to do, looking on from the current one and then from the start. */
export function placeAfter(current: OnboardingTask, facts: OnboardingFacts, passed: Passed): OnboardingPlace {
    const tasks = tasksOf(facts);
    const index = tasks.indexOf(current);
    const others = [...tasks.slice(index + 1), ...tasks.slice(0, Math.max(0, index))];

    return others.find((task) => isOpen(task, facts, passed)) ?? 'done';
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
