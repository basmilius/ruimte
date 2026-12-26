import { expect, test } from 'bun:test';
import { freeName } from './free-name';

test('a taken name gets the first number that is free, from 2', () => {
    expect(freeName('site', new Set())).toBe('site');
    expect(freeName('site', new Set(['site']))).toBe('site 2');
    expect(freeName('site', new Set(['site', 'site 2']))).toBe('site 3');
});
