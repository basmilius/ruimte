import { describe, expect, test } from 'bun:test';
import { fakeProvider } from '../../testing/fake-provider';
import { availableAgents } from './agent-availability';

describe('availableAgents', () => {
    test('offers the frontier labs, then the rest, then the API providers, each by name, whatever order the machine sent', () => {
        const providers = [
            fakeProvider('grok', 'Grok'),
            fakeProvider('claude', 'Claude Code'),
            fakeProvider('nanogpt', 'NanoGPT'),
            fakeProvider('codex', 'Codex'),
            fakeProvider('copilot', 'GitHub Copilot'),
            fakeProvider('anthropic-claude-api', 'Claude API'),
            fakeProvider('antigravity', 'Antigravity'),
            fakeProvider('kimi', 'Kimi', { installed: false })
        ];
        const names = availableAgents(providers, 'chat').map((entry) => entry.name);
        expect(names).toEqual(['Claude Code', 'Codex', 'Antigravity', 'GitHub Copilot', 'Grok', 'Claude API', 'NanoGPT']);
    });
});
