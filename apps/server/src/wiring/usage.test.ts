import { describe, expect, test } from 'bun:test';
import type { LimitAccounts } from '@adecore/agents/usage';
import { withoutNanoGptUntilKeyed } from './usage.ts';

describe('plan limits of NanoGPT', () => {
    const accounts: LimitAccounts = {
        list: () => [
            { id: 'claude', kind: 'claude', label: 'Claude', isDefault: true },
            { id: 'nanogpt', kind: 'nanogpt', label: 'NanoGPT', isDefault: true }
        ],
        envFor: () => ({}),
        lastUsedAt: () => null
    };

    test('are left out while no key is set, and come back once one is', () => {
        let keyed = false;
        const limited = withoutNanoGptUntilKeyed(accounts, () => keyed);

        expect(limited.list().map((account) => account.kind)).toEqual(['claude']);
        keyed = true;
        expect(limited.list().map((account) => account.kind)).toEqual(['claude', 'nanogpt']);
    });
});
