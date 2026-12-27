import { describe, expect, test } from 'bun:test';
import { hasHooks } from '../agents/hooks.ts';
import { ProviderRegistry } from './registry.ts';
import { tableKinds } from './table.ts';

describe('ProviderRegistry', () => {
    test('lists CLIs and API providers with their capabilities, the frontier labs first and the API providers last', async () => {
        const registry = new ProviderRegistry({ detect: async () => ({ installed: true, version: '1.2.3' }) });
        const providers = await registry.list();
        expect(providers.map((provider) => provider.kind).toSorted()).toEqual(tableKinds().toSorted());
        expect(providers.map((provider) => provider.name)).toEqual(['Claude Code', 'Codex', 'Antigravity', 'GitHub Copilot', 'Grok', 'Claude API', 'NanoGPT']);
        expect(providers.map((provider) => provider.capabilities.chat)).toEqual([true, true, true, true, true, true, true]);
        expect(providers.map((provider) => provider.capabilities.terminal)).toEqual([true, true, true, true, true, false, false]);
        for (const provider of providers) {
            expect(provider.capabilities.hooks).toBe(hasHooks(provider.kind));
        }
    });
});
