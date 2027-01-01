import { describe, expect, test } from 'bun:test';
import { AGENT_FEATURES } from './list.ts';

describe('agent features', () => {
    test('are named once each', () => {
        const names = AGENT_FEATURES.map((feature) => feature.name);

        expect(new Set(names).size).toBe(names.length);
    });

    test('define no action twice, and preview only what they define', () => {
        const defined = AGENT_FEATURES.flatMap((feature) => Object.keys(feature.actions ?? {}));

        expect(new Set(defined).size).toBe(defined.length);

        for (const feature of AGENT_FEATURES) {
            for (const name of feature.previews ?? []) {
                expect(Object.keys(feature.actions ?? {})).toContain(name);
            }
        }
    });
});
