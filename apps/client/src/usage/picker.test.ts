import { describe, expect, test } from 'bun:test';
import { usageEndpointFor } from './picker';

describe('which machine the usage page is about', () => {
    test('the workspace machine until one is picked, which then holds, unless this client no longer knows it', () => {
        const known = ['local', 'pi'];
        expect(usageEndpointFor(null, known, 'local')).toBe('local');
        expect(usageEndpointFor('pi', known, 'laptop')).toBe('pi');
        expect(usageEndpointFor('gone', known, 'local')).toBe('local');
    });
});
