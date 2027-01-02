import { expect, test } from 'bun:test';
import { isoWeekOf } from './index.ts';

test('an ISO week starts on Monday and week 1 holds the first Thursday', () => {
    expect(isoWeekOf('2026-10-15')).toBe('2026-W42');
    expect(isoWeekOf('2026-10-12')).toBe('2026-W42');
    expect(isoWeekOf('2026-10-11')).toBe('2026-W41');
    expect(isoWeekOf('2027-01-01')).toBe('2026-W53');
    expect(isoWeekOf('2025-12-29')).toBe('2026-W01');
});
