import { siClaude, siGithubcopilot } from 'simple-icons';
import { PROVIDER_MARKS } from '../app/provider-marks.ts';

export interface Provider {
    readonly name: string;
    readonly mark: string;

    /* Whether the mark is a tile with its shape cut out of it. */
    readonly cutOut?: boolean;

    /* The models its picker lists, without the ones under Legacy, or what it runs instead. */
    readonly models: readonly string[];
    readonly note?: string;
    readonly access: string;
}

export const PROVIDERS: readonly Provider[] = [
    {
        name: 'Claude Code',
        mark: siClaude.path,
        models: ['Claude Fable 5.2', 'Claude Opus 5.6', 'Claude Sonnet 5.6', 'Claude Haiku 5.5'],
        access: 'Your login'
    },
    { name: 'Codex', mark: PROVIDER_MARKS.codex, models: ['GPT-6.3 Astra', 'GPT-6.2 Sol', 'GPT-6.1 Terra', 'GPT-6 Luna'], access: 'Your login' },
    {
        name: 'GitHub Copilot',
        mark: siGithubcopilot.path,
        models: ['Claude Sonnet 4.6', 'Claude Haiku 4.5', 'GPT-5.3-Codex', 'MAI-Code-1.1-Flash'],
        access: 'Your login'
    },
    { name: 'Grok', mark: PROVIDER_MARKS.grok, models: ['Grok 4.7', 'Grok 4.7 Build Fast'], access: 'Your login' },
    { name: 'Antigravity', mark: PROVIDER_MARKS.antigravity, models: ['Gemini 4 Carbon', 'Gemini 4 Neon', 'Gemini Helium'], access: 'Your login' },
    { name: 'Claude API', mark: PROVIDER_MARKS.claudeApi, cutOut: true, models: [], note: 'Claude Code, paid per token', access: 'Anthropic API key' },
    { name: 'NanoGPT', mark: PROVIDER_MARKS.nanogpt, models: [], note: 'The models of its subscription', access: 'NanoGPT key' }
];
