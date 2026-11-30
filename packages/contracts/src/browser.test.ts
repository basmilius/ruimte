import { describe, expect, test } from 'bun:test';
import { BrowserInputPayloadSchema } from './index.ts';

describe('browser contracts', () => {
    test('accepts bounded input and rejects unbounded pasted text', () => {
        expect(BrowserInputPayloadSchema.safeParse({ browserId: 'node-1', input: { kind: 'pointer', phase: 'down', x: 20, y: 30 } }).success).toBe(true);
        expect(BrowserInputPayloadSchema.safeParse({ browserId: 'node-1', input: { kind: 'text', text: 'x'.repeat(65537) } }).success).toBe(false);
    });
});
