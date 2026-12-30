import { describe, expect, test } from 'bun:test';
import type { ProviderAccounts, ProviderAccountStatus } from '@ruimte/contracts';
import { fakeProvider } from '../../testing/fake-provider';
import { agentStandingOf } from './agent-standing';

const CLAUDE = fakeProvider('claude', 'Claude Code');
const CODEX = fakeProvider('codex', 'Codex');
const API = fakeProvider('nanogpt', 'NanoGPT');

function accounts(states: Record<string, ProviderAccountStatus['state']>, turnedOff: string[] = []): ProviderAccounts {
    return {
        accounts: Object.fromEntries(Object.keys(states).map((id) => [id, { kind: id.split('_')[0]!, ...(turnedOff.includes(id) ? { enabled: false } : {}) }])),
        statuses: Object.entries(states).map(([id, state]) => ({ id, kind: id.split('_')[0]!, state })) as ProviderAccountStatus[]
    };
}

describe('whether a machine has an agent to ask', () => {
    test('a machine that did not say yet keeps nobody from asking', () => {
        expect(agentStandingOf(undefined, null)).toBe('ready');
        expect(agentStandingOf({ providers: [] }, null)).toBe('ready');
        expect(agentStandingOf({ providers: [CLAUDE] }, null)).toBe('ready');
    });

    test('is missing where nothing is installed', () => {
        expect(agentStandingOf({ providers: [{ ...CLAUDE, installed: false }] }, null)).toBe('missing');
    });

    test('is signed out only where no installed agent can answer', () => {
        const both = { providers: [CLAUDE, CODEX] };
        expect(agentStandingOf(both, accounts({ claude: 'signed-out', codex: 'signed-out' }))).toBe('signed-out');
        expect(agentStandingOf(both, accounts({ claude: 'signed-out', claude_work: 'ready', codex: 'signed-out' }))).toBe('ready');
        expect(agentStandingOf(both, accounts({ claude: 'signed-out', claude_work: 'ready', codex: 'signed-out' }, ['claude_work']))).toBe('signed-out');
        expect(agentStandingOf({ providers: [CLAUDE, API] }, accounts({ claude: 'signed-out' }))).toBe('ready');
    });
});
