import { describe, expect, test } from 'bun:test';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tempHomes } from '../temp-home-test-helpers.ts';
import type { ApiFetch } from './keyed-api-service.ts';
import { NANOGPT_URL, NanoGptService } from './nanogpt-service.ts';

const home = tempHomes('ruimte-nanogpt-');

const MODELS = {
    data: [
        { id: 'plain-chat', name: 'Plain chat' },
        { id: 'tool-model', name: 'Tool model', context_length: 128_000, capabilities: { tool_calling: true } },
        { id: 'tool-model:online', name: 'Tool model online', capabilities: { tool_calling: true } }
    ]
};

function api(status = 200): { request: ApiFetch; calls: Array<{ url: string; init?: RequestInit }> } {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    return {
        calls,
        request: async (url, init) => {
            calls.push({ url, init });
            // Like NanoGPT, the model list answers any key; only the usage checks it.
            if (url === `${NANOGPT_URL}/usage`) {
                return new Response('{}', { status });
            }
            return new Response(JSON.stringify(MODELS));
        }
    };
}

describe('NanoGPT subscription', () => {
    test('a saved key is checked against the subscription API and offers only the plain included models', async () => {
        const folder = await home();
        const { request, calls } = api();
        const service = new NanoGptService(request);
        await service.load(folder);

        expect(await service.configure('  nano-key  ')).toMatchObject({ configured: true, models: 2 });
        expect(calls.map((call) => call.url)).toEqual([`${NANOGPT_URL}/usage`, `${NANOGPT_URL}/models?detailed=true`]);
        for (const call of calls) {
            expect(call.init?.redirect).toBe('error');
            expect(new Headers(call.init?.headers).get('authorization')).toBe('Bearer nano-key');
        }
        expect(service.catalog.list().map((model) => model.slug)).toEqual(['plain-chat', 'tool-model']);
        // The default is a model that can use the project tools.
        expect(service.catalog.defaultModel).toBe('tool-model');
        expect(service.catalog.contextWindowFor({ model: 'tool-model', options: {} })).toBe(128_000);
        expect(service.supportsTools('tool-model')).toBe(true);
        expect(service.supportsTools('plain-chat')).toBe(false);
        // The picker marks the models that can use tools; every model here is the subscription's, so none carries a badge.
        expect(service.catalog.list().map((model) => [model.tools, model.badge])).toEqual([
            [false, undefined],
            [true, undefined]
        ]);
    });

    test('continuing on gives a chat the runs a person set, continuing off a single one', async () => {
        const service = new NanoGptService(api().request);
        await service.load(await home());
        expect(service.runLimits()).toEqual({ roundsPerRun: 40, runs: 5 });

        await service.setSettings({ autoContinue: false });
        expect(service.runLimits()).toEqual({ roundsPerRun: 40, runs: 1 });
    });

    // How a key is kept, removed and refreshed, and how settings are kept, is KeyedApiService's, held by anthropic-claude-api-service.test.ts.
    test('a rejected key is not saved and says why without the response body', async () => {
        const folder = await home();
        const service = new NanoGptService(api(401).request);
        await service.load(folder);

        await expect(service.configure('wrong-key')).rejects.toThrow('NanoGPT rejected the API key.');
        expect(service.status()).toMatchObject({ configured: false, models: 0 });
        await expect(stat(join(folder, 'nanogpt', 'credential'))).rejects.toThrow();
    });

    test('a subscription without included models is refused', async () => {
        const folder = await home();
        const service = new NanoGptService(async (url) =>
            url.endsWith('/usage') ? new Response('{}') : new Response(JSON.stringify({ data: [{ id: 'paid:route' }] }))
        );
        await service.load(folder);

        await expect(service.configure('nano-key')).rejects.toThrow('NanoGPT returned no models included in the subscription.');
        expect(service.status().configured).toBe(false);
    });

    test('the models carry who made them', async () => {
        const folder = await home();
        const service = new NanoGptService(async (url) =>
            url.endsWith('/usage')
                ? new Response('{}')
                : new Response(JSON.stringify({ data: [{ id: 'z-ai/glm-5.3', name: 'GLM 5.3' }, { id: 'deepseek-chat' }] }))
        );
        await service.load(folder);
        await service.configure('nano-key');
        expect(service.catalog.list().map((model) => [model.slug, model.vendor])).toEqual([
            ['z-ai/glm-5.3', 'Z.ai'],
            ['deepseek-chat', 'DeepSeek']
        ]);
    });
});

describe('NanoGPT usage', () => {
    const quota = {
        active: true,
        state: 'active',
        limits: { dailyInputTokens: 10_000_000, weeklyInputTokens: 60_000_000, dailyImages: null },
        dailyInputTokens: { used: 2_500_000, remaining: 7_500_000, percentUsed: 0.25, resetAt: 1_792_000_000_000, degraded: false },
        weeklyInputTokens: { used: 12_000_000, remaining: 48_000_000, percentUsed: 0.2, resetAt: 1_792_300_000_000, degraded: false },
        dailyImages: null
    };

    test('the plan is read with the saved key and drawn as a daily and a weekly window', async () => {
        const folder = await home();
        const calls: Array<{ url: string; init?: RequestInit }> = [];
        const service = new NanoGptService(async (url, init) => {
            calls.push({ url, init });
            if (url === `${NANOGPT_URL}/models?detailed=true`) {
                return new Response(JSON.stringify(MODELS));
            }
            return new Response(JSON.stringify(quota));
        });
        await service.load(folder);
        await service.configure('nano-key');
        calls.length = 0;

        const plan = await service.readPlan();
        expect(calls.map((call) => call.url)).toEqual([`${NANOGPT_URL}/usage`]);
        expect(new Headers(calls[0]!.init?.headers).get('authorization')).toBe('Bearer nano-key');
        expect(plan).toMatchObject({ plan: 'Subscription' });
        expect('windows' in plan ? plan.windows.map((window) => [window.id, window.used]) : []).toEqual([
            ['daily_input', 0.25],
            ['weekly_input', 0.2]
        ]);
    });

    test('without a key it says so and never asks NanoGPT', async () => {
        const folder = await home();
        const { request, calls } = api();
        const service = new NanoGptService(request);
        await service.load(folder);

        expect(await service.readPlan()).toEqual({ unavailable: { reason: 'no-subscription', message: 'Add a NanoGPT API key in Settings.' } });
        expect(calls).toHaveLength(0);
    });

    test('a refused read throws, so the monitor keeps the last numbers', async () => {
        const folder = await home();
        let status = 200;
        const service = new NanoGptService(async (url) =>
            url.endsWith('/models?detailed=true') ? new Response(JSON.stringify(MODELS)) : new Response('{}', { status })
        );
        await service.load(folder);
        await service.configure('nano-key');
        status = 429;
        await expect(service.readPlan()).rejects.toThrow('NanoGPT reached a limit');
    });

    // What a logged call holds, cached tokens apart from input, is nanogpt-provider.test.ts.
    test('every call is announced once it is logged, to whoever follows the quota', async () => {
        const folder = await home();
        const service = new NanoGptService(api().request);
        await service.load(folder);
        const heard: string[] = [];
        const stop = service.onCall(() => heard.push('call'));
        await service.logUsage({ model: 'tool-model', session: 's-1', cwd: '/work', prompt: 10, cached: 0, completion: 2, reasoning: 0 });
        stop();
        await service.logUsage({ model: 'tool-model', session: 's-1', cwd: '/work', prompt: 10, cached: 0, completion: 2, reasoning: 0 });
        expect(heard).toEqual(['call']);
    });
});
