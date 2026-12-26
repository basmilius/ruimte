import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { slotNamesOf } from './generate-extension-vocabularies.ts';

const client = readFileSync(join(import.meta.dir, '../../extension/client.d.ts'), 'utf8');

describe('the vocabularies read from the .d.ts of @ruimte/extension', () => {
    test('name each slot once', () => {
        const slots = slotNamesOf(client);

        expect(slots.length).toBeGreaterThan(30);
        expect(new Set(slots).size).toBe(slots.length);
    });
});
