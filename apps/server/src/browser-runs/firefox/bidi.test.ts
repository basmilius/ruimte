import { expect, test } from 'bun:test';
import { valueOf } from './bidi.ts';

test('a value of the page comes back as it was, an object that comes twice included', () => {
    const shared = { type: 'object', internalId: 'one', value: [['ok', { type: 'boolean', value: true }]] };
    expect(
        valueOf({
            type: 'array',
            value: [{ type: 'number', value: 3 }, { type: 'number', value: '-Infinity' }, { type: 'null' }, shared, { type: 'object', internalId: 'one' }]
        })
    ).toEqual([3, Number.NEGATIVE_INFINITY, null, { ok: true }, { ok: true }]);
});

test('what JSON does not hold keeps nothing of what it is', () => {
    expect(valueOf({ type: 'function' })).toBeUndefined();
    expect(valueOf({ type: 'node', value: { nodeType: 1 } })).toEqual({});
});
