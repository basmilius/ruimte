import { describe, expect, test } from 'bun:test';
import type { AgentKind, ProviderInfo } from '@ruimte/contracts';
import { untilChecked } from '../until-test-helpers.ts';
import type { SessionEvent } from '../wire.ts';
import { ProviderFeed } from './provider-feed.ts';

function changingProviders() {
    let listener: (kind: AgentKind) => void = () => undefined;
    let lists = 0;
    return {
        onChange(next: (kind: AgentKind) => void): () => void {
            listener = next;
            return () => undefined;
        },
        current(): Promise<ProviderInfo[]> {
            lists += 1;
            return Promise.resolve([{ kind: 'grok', name: `Grok ${lists}` } as ProviderInfo]);
        },
        change(kind: AgentKind): void {
            listener(kind);
        },
        get lists(): number {
            return lists;
        }
    };
}

/* A client of a feed on these providers; `count` resolves once it heard that many events. */
function listener(providers: ReturnType<typeof changingProviders>) {
    const heard: SessionEvent[] = [];
    const { until, recheck } = untilChecked();
    new ProviderFeed(providers).subscribe('a', (event) => {
        heard.push(event);
        recheck();
    });
    return { heard, count: (events: number) => until(() => heard.length >= events) };
}

describe('ProviderFeed', () => {
    test('sends every client the list as it stands once a provider changed', async () => {
        const providers = changingProviders();
        const { heard, count } = listener(providers);
        providers.change('grok');
        await count(1);
        expect(heard).toEqual([{ event: 'provider.changed', payload: { providers: [{ kind: 'grok', name: 'Grok 1' } as ProviderInfo] } }]);
    });

    test('changes that come while a list is on its way go out as one more', async () => {
        const providers = changingProviders();
        const { heard, count } = listener(providers);
        providers.change('grok');
        providers.change('copilot');
        providers.change('grok');
        await count(2);
        expect(providers.lists).toBe(2);
        expect(heard).toHaveLength(2);
    });
});
