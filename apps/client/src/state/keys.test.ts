import { describe, expect, test } from 'bun:test';
import { dropEndpoint, endpointKey, isOfEndpoint, splitKey } from '@/state/keys';

describe('an endpoint key', () => {
    test('splits on the first colon, so an id that carries one survives, and a key without a machine is an id alone', () => {
        expect(splitKey('Xk3p:view:with:colons')).toEqual({ endpointId: 'Xk3p', id: 'view:with:colons' });
        expect(splitKey('term-a1')).toEqual({ endpointId: '', id: 'term-a1' });
    });

    test('never mistakes one machine for another whose id starts the same', () => {
        expect(isOfEndpoint(endpointKey('Xk3p', 'n1'), 'Xk3')).toBe(false);
        expect(isOfEndpoint(endpointKey('Xk3', 'n1'), 'Xk3')).toBe(true);
    });
});

test('dropping a machine keeps every row of the machines that stay, in a new object so a store notices', () => {
    const rows = { 'local:n1': 1, 'local:n2': 2, 'Xk3p:n1': 3 };
    expect(dropEndpoint(rows, 'local')).toEqual({ 'Xk3p:n1': 3 });
    expect(dropEndpoint(rows, 'gone')).toEqual(rows);
    expect(dropEndpoint(rows, 'gone')).not.toBe(rows);
});
