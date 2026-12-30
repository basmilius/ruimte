import { describe, expect, test } from 'bun:test';
import type { AgentKind, ProviderAccounts, ProviderAccountStatus, ProviderInfo } from '@ruimte/contracts';
import {
    cliRowsOf,
    doneCount,
    factsOf,
    firstPlace,
    integrationsPhaseOf,
    isDone,
    joinNames,
    missingClisOf,
    placeAfter,
    summaryOf,
    taskLine,
    tasksOf,
    type OnboardingFacts,
    type OnboardingPlace,
    type OnboardingTask
} from './tasks';

function provider(kind: AgentKind, name: string, installed: boolean): ProviderInfo {
    return {
        kind,
        name,
        installed,
        version: installed ? '1.0.0' : null,
        models: [],
        defaultModel: null,
        // Only whether it chats is read here.
        capabilities: { chat: kind !== 'antigravity' } as ProviderInfo['capabilities'],
        resumeCommand: ''
    };
}

function status(id: string, kind: string, state: ProviderAccountStatus['state']): ProviderAccountStatus {
    return {
        id,
        kind,
        state,
        email: null,
        plan: null,
        organization: null,
        home: '',
        message: null,
        checkedAt: 1
    };
}

const PROVIDERS = [
    provider('claude', 'Claude Code', true),
    provider('codex', 'Codex', true),
    provider('antigravity', 'Antigravity', false),
    provider('copilot', 'Copilot', false)
];

function accounts(states: Partial<Record<string, ProviderAccountStatus['state']>>): ProviderAccounts {
    return {
        accounts: {
            claude: { kind: 'claude' },
            claude_work: { kind: 'claude', label: 'Work', home: '~/.claude_work' },
            codex: { kind: 'codex' }
        },
        statuses: [
            status('claude', 'claude', states.claude ?? 'signed-out'),
            status('claude_work', 'claude', states.claude_work ?? 'signed-out'),
            status('codex', 'codex', states.codex ?? 'signed-out')
        ],
        loginCommands: { claude: 'claude auth login', codex: 'codex login' }
    };
}

function facts(patch: Partial<OnboardingFacts> = {}): OnboardingFacts {
    return { introSeen: false, loggedIn: [], notLoggedIn: [], integrations: 'none', computer: 'off', ...patch };
}

const NOTHING_PASSED: ReadonlySet<OnboardingTask> = new Set();

describe('the tasks of the onboarding', () => {
    test('offer computer use only where the helper can run', () => {
        expect(tasksOf(facts({ computer: 'off' }))).toEqual(['intro', 'providers', 'computer']);
        expect(tasksOf(facts({ computer: 'unknown' }))).toEqual(['intro', 'providers', 'computer']);
        expect(tasksOf(facts({ computer: 'unsupported' }))).toEqual(['intro', 'providers']);
        expect(tasksOf(facts({ computer: 'unavailable' }))).toEqual(['intro', 'providers']);
    });

    test('ask about the settings of the CLIs before computer use, where there is a CLI to ask about', () => {
        const claude = { provider: 'claude', state: 'unset', reviewed: false } as const;
        expect(integrationsPhaseOf(null)).toBe('none');
        expect(integrationsPhaseOf({ providers: [], fixed: false })).toBe('none');
        expect(integrationsPhaseOf({ providers: [claude], fixed: true })).toBe('none');
        expect(integrationsPhaseOf({ providers: [claude], fixed: false })).toBe('asks');
        expect(integrationsPhaseOf({ providers: [{ ...claude, state: 'off', reviewed: true }], fixed: false })).toBe('answered');
        expect(tasksOf(facts({ integrations: 'asks' }))).toEqual(['intro', 'providers', 'integrations', 'computer']);
        expect(isDone('integrations', facts({ integrations: 'asks' }))).toBe(false);
        expect(isDone('integrations', facts({ integrations: 'answered' }))).toBe(true);
    });

    test('end after every task was passed once, whatever was left undone', () => {
        const left = facts({ introSeen: true, integrations: 'asks' });
        const tasks = tasksOf(left);
        const walk = (from: OnboardingTask): OnboardingPlace[] => {
            const places: OnboardingPlace[] = [from];
            const passed = new Set<OnboardingTask>();

            for (let at: OnboardingPlace = from; at !== 'done' && places.length < 10;) {
                const next: OnboardingPlace = placeAfter(tasks, at, left, passed);
                passed.add(at);
                places.push(next);
                at = next;
            }

            return places;
        };

        expect(walk('providers')).toEqual(['providers', 'integrations', 'computer', 'done']);
        expect(walk('computer')).toEqual(['computer', 'providers', 'integrations', 'done']);
    });

    test('are done once seen, once a provider is logged in, and once computer use is ready', () => {
        expect(isDone('intro', facts({ introSeen: true }))).toBe(true);
        expect(isDone('providers', facts({ loggedIn: ['Codex'] }))).toBe(true);
        expect(isDone('providers', facts({ notLoggedIn: ['Codex'] }))).toBe(false);
        expect(isDone('computer', facts({ computer: 'grants' }))).toBe(false);
        expect(isDone('computer', facts({ computer: 'ready' }))).toBe(true);
        expect(doneCount(tasksOf(facts({ computer: 'ready' })), facts({ introSeen: true, computer: 'ready' }))).toBe(2);
    });

    test('open on the first task not done, and move on to the next one that is not', () => {
        const tasks = tasksOf(facts());
        expect(firstPlace(tasks, facts())).toBe('intro');
        expect(firstPlace(tasks, facts({ introSeen: true }))).toBe('providers');
        expect(firstPlace(tasks, facts({ introSeen: true, loggedIn: ['Codex'], computer: 'ready' }))).toBe('done');
        expect(placeAfter(tasks, 'intro', facts({ introSeen: true }), NOTHING_PASSED)).toBe('providers');
        expect(placeAfter(tasks, 'intro', facts({ introSeen: true, loggedIn: ['Codex'] }), NOTHING_PASSED)).toBe('computer');
        // Skipping the last task goes back to one the person did not see yet, and to the end once none is.
        expect(placeAfter(tasks, 'computer', facts({ loggedIn: ['Codex'] }), NOTHING_PASSED)).toBe('intro');
        expect(placeAfter(tasks, 'computer', facts({ introSeen: true, loggedIn: ['Codex'] }), NOTHING_PASSED)).toBe('done');
    });
});

describe('the providers task', () => {
    test('API providers never become CLIs to install or log in to', () => {
        const apis = [provider('nanogpt', 'NanoGPT', true), provider('anthropic-claude-api', 'Claude API', true)];
        expect(cliRowsOf(apis, accounts({}))).toEqual([]);
        expect(missingClisOf(apis)).toEqual([]);
    });

    test('lists the installed CLIs, logs in the default account and keeps the missing ones apart', () => {
        const rows = cliRowsOf(PROVIDERS, accounts({ claude_work: 'ready' }));
        expect(rows.map((row) => row.provider.kind)).toEqual(['claude', 'codex']);
        expect(rows[0]?.loggedIn?.id).toBe('claude_work');
        expect(rows[0]?.loginAccount?.id).toBe('claude');
        expect(rows[1]?.loggedIn).toBeNull();
        expect(missingClisOf(PROVIDERS).map((entry) => entry.name)).toEqual(['Antigravity', 'Copilot']);
        expect(joinNames(['A', 'B'])).toBe('A and B');
        expect(joinNames(['A', 'B', 'C'])).toBe('A, B and C');
    });

    test('counts a login only for a CLI that has one, and says who', () => {
        const antigravity = cliRowsOf([provider('antigravity', 'Antigravity', true)], {
            ...accounts({}),
            accounts: { antigravity: { kind: 'antigravity' } },
            statuses: [status('antigravity', 'antigravity', 'ready')]
        });
        expect(antigravity[0]?.canLogIn).toBe(false);
        expect(antigravity[0]?.loggedIn).toBeNull();
        const done = factsOf(true, cliRowsOf(PROVIDERS, accounts({ claude: 'ready' })), 'none', 'off');
        expect(done.loggedIn).toEqual(['Claude Code']);
        expect(done.notLoggedIn).toEqual(['Codex']);
        expect(taskLine('providers', done)).toBe('Claude Code logged in');
        expect(taskLine('providers', facts())).toBe('Not set up yet');
    });
});

describe('the end of the walk', () => {
    test('says what is done and what waits where', () => {
        const tasks = tasksOf(facts({ computer: 'ready' }));
        expect(summaryOf(tasks, facts({ loggedIn: ['Claude Code'], notLoggedIn: ['Codex'], computer: 'ready' }))).toBe(
            'Claude Code is logged in and computer use is on. Log in to Codex later under Settings › Providers.'
        );
        expect(summaryOf(tasks, facts({ loggedIn: ['Claude Code', 'Codex'], computer: 'off' }))).toBe(
            'Claude Code and Codex are logged in. Turn on computer use later under Settings › Agents › Computer use.'
        );
        expect(summaryOf(tasksOf(facts({ computer: 'unsupported' })), facts({ computer: 'unsupported' }))).toBe(
            'Log in to an agent under Settings › Providers before your first chat.'
        );
    });
});
