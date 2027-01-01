import { describe, expect, test } from 'bun:test';
import type { ChatItem } from '@ruimte/contracts';
import { namedAccount } from './agents.ts';
import type { AgentCall, AgentHost } from './host.ts';

function user(id: string, text: string, turnId: string | null): ChatItem {
    return { id, kind: 'user', text, createdAt: 1, turnId } as ChatItem;
}

function turn(id: string, origin: 'user' | 'agent'): ChatItem {
    return { id, kind: 'turn', turnId: id, state: 'done', origin, createdAt: 1, endedAt: 2, costUsd: 0 } as ChatItem;
}

const ACCOUNTS = [
    { id: 'codex_work', kind: 'codex', label: 'Codex Work' },
    { id: 'claude-two', kind: 'claude', label: 'Claude Two' }
];

function callWith(items: ChatItem[] | null, off: readonly string[] = []): AgentCall {
    const host = {
        starts: { accountOf: () => ({ kind: 'codex', account: 'codex_home' }), accountsOff: () => off, accounts: () => ACCOUNTS },
        chatThreads: { items: async () => items, info: async () => null }
    } as unknown as AgentHost;

    return { caller: 'chat-1', host };
}

describe('namedAccount', () => {
    const named = [turn('t1', 'user'), user('u1', 'Run it on @account:codex/codex_work.', 't1')];

    test('inherits the opener account as before when the call names none', async () => {
        expect(await namedAccount(callWith(named), 'codex', 'p1', null, null)).toBe('codex_home');
    });

    test('takes an account a person spelled in the chat, for the CLI it names', async () => {
        expect(await namedAccount(callWith(named), 'codex', 'p1', 'codex_work', null)).toBe('codex_work');
    });

    test('takes the account of a model a person tagged on it', async () => {
        const onModel = [turn('t1', 'user'), user('u1', 'Review with @model:codex:codex_work/gpt-5.', 't1')];

        expect(await namedAccount(callWith(onModel), 'codex', 'p1', 'codex_work', null)).toBe('codex_work');
        await expect(namedAccount(callWith(onModel), 'claude', 'p1', 'codex_work', null)).rejects.toMatchObject({ code: 'account-other-cli' });
    });

    test('takes the tag itself, as the person wrote it', async () => {
        const onModel = [turn('t1', 'user'), user('u1', 'Review with @model:codex:codex_work/gpt-5.', 't1')];

        expect(await namedAccount(callWith(named), 'codex', 'p1', '@account:codex/codex_work', null)).toBe('codex_work');
        expect(await namedAccount(callWith(onModel), 'codex', 'p1', '@model:codex:codex_work/gpt-5', null)).toBe('codex_work');
    });

    test('refuses a tag no person wrote, one of another CLI and a model without an account', async () => {
        await expect(namedAccount(callWith(named), 'codex', 'p1', '@account:codex/codex_other', null)).rejects.toMatchObject({ code: 'account-not-named' });
        await expect(namedAccount(callWith([]), 'codex', 'p1', '@account:codex/codex_work', null)).rejects.toMatchObject({ code: 'account-not-named' });
        await expect(namedAccount(callWith(named), 'claude', 'p1', '@account:codex/codex_work', null)).rejects.toMatchObject({ code: 'account-other-cli' });
        await expect(namedAccount(callWith(named), 'claude', 'p1', '@model:codex:codex_work/gpt-5', null)).rejects.toMatchObject({ code: 'account-other-cli' });
        await expect(namedAccount(callWith(named), 'codex', 'p1', '@model:codex/gpt-5', null)).rejects.toMatchObject({ code: 'account-not-named' });
    });

    test('takes an account a person named by its label in plain words, by id or by that label', async () => {
        const inWords = [turn('t1', 'user'), user('u1', 'Use opus sub-agents on the account claude two.', 't1')];

        expect(await namedAccount(callWith(inWords), 'claude', 'p1', 'claude-two', null)).toBe('claude-two');
        expect(await namedAccount(callWith(inWords), 'claude', 'p1', 'Claude Two', null)).toBe('claude-two');
        await expect(namedAccount(callWith(inWords), 'codex', 'p1', 'codex_work', null)).rejects.toMatchObject({ code: 'account-not-named' });
    });

    test('refuses a label that only sits inside a longer word', async () => {
        const inWord = [turn('t1', 'user'), user('u1', 'Claude Twofold is no account.', 't1')];

        await expect(namedAccount(callWith(inWord), 'claude', 'p1', 'claude-two', null)).rejects.toMatchObject({ code: 'account-not-named' });
    });

    test('refuses an account only an agent turn spelled, one no message spelled, or any for a terminal caller', async () => {
        const fromAgent = [turn('t1', 'agent'), user('u1', '@account:codex/codex_work', 't1')];

        await expect(namedAccount(callWith(fromAgent), 'codex', 'p1', 'codex_work', null)).rejects.toMatchObject({ code: 'account-not-named' });
        await expect(namedAccount(callWith(named), 'codex', 'p1', 'codex_other', null)).rejects.toMatchObject({ code: 'account-not-named' });
        await expect(namedAccount(callWith(null), 'codex', 'p1', 'codex_work', null)).rejects.toMatchObject({ code: 'account-not-named' });
    });

    test('refuses an account the project turned off', async () => {
        await expect(namedAccount(callWith(named, ['codex_work']), 'codex', 'p1', 'codex_work', null)).rejects.toMatchObject({ code: 'account-off' });
    });

    test('refuses an account for an agent on another machine', async () => {
        await expect(namedAccount(callWith(named), 'codex', 'p1', 'codex_work', 'studio')).rejects.toMatchObject({ code: 'account-elsewhere' });
    });
});
