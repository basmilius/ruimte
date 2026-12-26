import { expect, test } from 'bun:test';
import { Dispatcher } from '../dispatcher.ts';
import type { AnthropicClaudeApiService } from '../providers/anthropic-claude-api-service.ts';
import { NanoGptService } from '../providers/nanogpt-service.ts';
import { tempHomes } from '../temp-home-test-helpers.ts';
import { providerKeysArea } from './provider-keys.ts';
import { askOnce, OWNER } from './test-helpers.ts';

const newHome = tempHomes('ruimte-provider-keys-');

test('a rejected NanoGPT key keeps the settings sent along with it out as well', async () => {
    const nanogpt = new NanoGptService(async () => new Response('{}', { status: 401 }));
    const dispatcher = new Dispatcher();

    await nanogpt.load(await newHome());
    providerKeysArea({ nanogpt, claudeApi: {} as AnthropicClaudeApiService }).handlers?.(dispatcher);

    const before = nanogpt.status().settings;
    const configure = (payload: object) => askOnce(dispatcher, { id: 'owner', access: OWNER }, 'nanogpt.configure', payload);

    expect(await configure({ apiKey: 'wrong', settings: { runs: 7 } })).toMatchObject({ ok: false });
    expect(nanogpt.status().settings).toEqual(before);
    expect(await configure({ settings: { runs: 7 } })).toMatchObject({ ok: true, result: { settings: { runs: 7 } } });
});
