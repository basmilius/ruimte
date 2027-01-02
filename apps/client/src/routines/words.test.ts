import { expect, test } from 'bun:test';
import { clockWords, scheduleWords } from './words';

// The test region writes its own clock, so a time is read back through the same words.
function at(time: string): string {
    return clockWords(time);
}

test('a repeat within a day names its days, its step and its first and last time', () => {
    expect(scheduleWords({ kind: 'interval', days: [1, 2, 3, 4, 5], every: 60, from: '09:00', to: '17:00' })).toBe(
        `Weekdays, every hour from ${at('09:00')} to ${at('17:00')}`
    );
    expect(scheduleWords({ kind: 'interval', days: [7, 6], every: 30, from: '08:00', to: '18:00' })).toBe(
        `Weekends, every 30 minutes from ${at('08:00')} to ${at('18:00')}`
    );
    expect(scheduleWords({ kind: 'interval', days: [1, 2, 3, 4, 5, 6, 7], every: 120, from: '10:00', to: '16:00' })).toBe(
        `Daily, every 2 hours from ${at('10:00')} to ${at('16:00')}`
    );
    expect(scheduleWords({ kind: 'interval', days: [3, 1], every: 15, from: '10:00', to: '11:00' })).toBe(
        `Mon, Wed, every 15 minutes from ${at('10:00')} to ${at('11:00')}`
    );
    expect(scheduleWords({ kind: 'interval', days: [2], every: 240, from: '06:00', to: '22:00' })).toBe(
        `Tuesday, every 4 hours from ${at('06:00')} to ${at('22:00')}`
    );
});
