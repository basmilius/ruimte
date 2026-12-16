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

    test('Antigravity is installed once `agy` is, and chats on `agy acp`', async () => {
        const probed: string[] = [];
        const registry = new ProviderRegistry({
            detect: async (command) => {
                probed.push(command);
                return { installed: command === 'agy', version: command === 'agy' ? '1.5.15' : null };
            }
        });
        const antigravity = (await registry.list()).find((provider) => provider.kind === 'antigravity');

        expect(antigravity).toMatchObject({ installed: true, version: '1.5.15', capabilities: { chat: true, terminal: true } });
        expect(registry.get('antigravity').command).toEqual(['agy', 'acp']);
        expect(probed).toContain('agy');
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

    test('a kind this daemon does not offer gets a provider that starts nothing, never another CLI', async () => {
        const provider = new ProviderRegistry().get('future-cli');
        expect(provider.kind).toBe('future-cli');
        expect(provider.capabilities.chat).toBe(false);
        expect(provider.capabilities.terminal).toBe(false);
        expect(await new ProviderRegistry({ detect: async () => ({ installed: true, version: null }) }).list()).not.toContainEqual(
            expect.objectContaining({ kind: 'future-cli' })
        );
    });

    describe('a single prompt', () => {
        const only = (...commands: string[]) => new ProviderRegistry({ detect: async (command) => ({ installed: commands.includes(command), version: null }) });

        // The arguments of each CLI's single prompt are its provider's, in ADE CORE; here only which CLI gets it.
        test('keeps the CLI a chat runs on first, and the order of the list after it', async () => {
            expect((await only('claude', 'agy').oneShotProvider('antigravity'))?.command[0]).toBe('agy');
            expect((await only('claude', 'agy').oneShotProvider())?.kind).toBe('claude');
            expect((await only('grok', 'copilot').oneShotProvider('grok'))?.kind).toBe('grok');
            expect((await only('copilot').oneShotProvider())?.kind).toBe('copilot');
            expect(await only().oneShotProvider()).toBeNull();
        });
    });
});
