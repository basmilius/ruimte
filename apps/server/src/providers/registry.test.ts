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

    /*
     * What an extra account takes from the default one, as `apps/server/README.md` ("Sharing the default Claude account")
     * names it. A change here changes what crosses between two of a person's accounts, so it changes that section too.
     */
    test('only Claude Code shares a setup between accounts: six entries by link and five settings by copy, never a login', () => {
        const registry = new ProviderRegistry();
        const sharing = tableKinds().filter((kind) => registry.get(kind).home?.share !== undefined);

        expect(sharing).toEqual(['claude']);
        expect(registry.get('claude').home?.share).toEqual({
            links: ['CLAUDE.md', 'rules', 'skills', 'agents', 'commands', 'output-styles'],
            seed: { file: 'settings.json', keys: ['permissions', 'hooks', 'model', 'statusLine', 'outputStyle'] }
        });
    });
});
