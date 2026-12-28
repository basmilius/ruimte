import { beforeEach, describe, expect, test } from 'bun:test';
import type { ProviderInfo } from '@ruimte/contracts';
import { Dispatcher } from '../dispatcher.ts';
import { ProviderRegistry } from '../providers/registry.ts';
import { PROVIDER_DETECT_INTERVAL_MS, providerDetectArea } from './provider-detect.ts';
import { askOnce, GUEST } from './test-helpers.ts';

let dispatcher: Dispatcher;
let clock: number;
let probes: string[];
let grokInstalled: boolean;
let accountChecks: number;
let modelReads: number;

beforeEach(() => {
    clock = 1_000_000;
    probes = [];
    grokInstalled = false;
    accountChecks = 0;
    modelReads = 0;
    const providers = new ProviderRegistry({
        detect: async (command) => {
            probes.push(command);
            return command === 'grok' ? { installed: grokInstalled, version: grokInstalled ? '1.0.0' : null } : { installed: false, version: null };
        }
    });
    dispatcher = new Dispatcher();
    const accounts = {
        refresh: async () => {
            accountChecks += 1;
        }
    };
    const refreshModels = async (): Promise<void> => {
        modelReads += 1;
    };
    providerDetectArea({ providers, accounts, refreshModels, feed: { subscribe: () => () => undefined }, now: () => clock }).handlers?.(dispatcher);
});

async function detect(): Promise<ProviderInfo[]> {
    const frame = (await askOnce(dispatcher, { id: 'client-1', access: GUEST }, 'provider.detect', {})) as {
        ok: boolean;
        result: { providers: ProviderInfo[] };
    };

    expect(frame.ok).toBe(true);
    return frame.result.providers;
}

function grokOf(providers: ProviderInfo[]): boolean {
    return providers.find((provider) => provider.kind === 'grok')?.installed === true;
}

describe('provider.detect', () => {
    test('probes, with the accounts and the models, again at most once per interval and answers from what it found in between', async () => {
        expect(grokOf(await detect())).toBe(false);
        const first = probes.length;
        expect(first).toBeGreaterThan(0);
        expect([accountChecks, modelReads]).toEqual([1, 1]);

        grokInstalled = true;
        clock += PROVIDER_DETECT_INTERVAL_MS - 1;
        expect(grokOf(await detect())).toBe(false);
        expect(probes.length).toBe(first);
        expect([accountChecks, modelReads]).toEqual([1, 1]);

        clock += 1;
        expect(grokOf(await detect())).toBe(true);
        expect(probes.length).toBe(first * 2);
        expect([accountChecks, modelReads]).toEqual([2, 2]);
    });
});
