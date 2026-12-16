import { describe, expect, test } from 'bun:test';
import type { AgentIntegrationsSummary } from '@ruimte/contracts';
import { pendingReview, providersToKeep } from './agent-integrations';

function summary(
    claude: AgentIntegrationsSummary['providers'][number]['state'],
    reviewed: boolean,
    fixed = false,
    codex: typeof claude = 'off'
): AgentIntegrationsSummary {
    return {
        providers: [
            { provider: 'claude', state: claude, reviewed },
            { provider: 'codex', state: codex, reviewed: true }
        ],
        fixed
    };
}

describe('pendingReview', () => {
    test.each([
        ['a machine that did not say', null, false],
        ['a provider nobody decided on', summary('off', true, false, 'unset'), true],
        ['a provider an earlier release wired up', summary('on', false), true],
        ['a reviewed provider', summary('on', true), false],
        ['--no-hooks', summary('unset', false, true), false]
    ])('%s', (_name, input, expected) => {
        expect(pendingReview(input)).toBe(expected);
    });
});

describe('providersToKeep', () => {
    test.each([
        ['keeps a migrated provider left without a choice', summary('on', false), [] as string[], null, ['claude']],
        ['skips one the person answered', summary('on', false), ['claude'], null, []],
        ['skips one the person is answering', summary('on', false), [], 'claude', []],
        ['skips a reviewed provider', summary('on', true), [], null, []],
        ['skips an unset provider', summary('unset', false), [], null, []]
    ])('%s', (_name, input, answered, busy, expected) => {
        expect(providersToKeep(input, answered, busy)).toEqual(expected);
    });
});
