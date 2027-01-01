import { describe, expect, test } from 'bun:test';
import { holdsTerms, searchTerms } from './search-terms';

describe('the terms of a search', () => {
    test('are found over all texts together, in any case, order and accent', () => {
        expect(holdsTerms(searchTerms('KLEUR een'), 'Één project', 'Kleur')).toBe(true);
        expect(holdsTerms(searchTerms('kléur'), 'Kleur')).toBe(true);
        expect(holdsTerms(searchTerms('kleur nowhere'), 'Kleur')).toBe(false);
    });

    test('a query of spaces finds nothing', () => {
        expect(holdsTerms(searchTerms('   '), 'Kleur')).toBe(false);
    });
});
