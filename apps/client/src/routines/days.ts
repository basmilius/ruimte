import { wallTimeOf, zonedTime } from '@ruimte/contracts';

/* Days as `YYYY-MM-DD`, read on the clock of one time zone. */

const DAY_MS = 24 * 60 * 60_000;

/* The day `at` falls on, as a date field and the day strip hold it. */
export function dayOf(at: number, timeZone: string): string {
    const { year, month, day } = wallTimeOf(at, timeZone);

    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function dayAfter(day: string, count: number): string {
    return new Date(Date.parse(`${day}T00:00:00Z`) + count * DAY_MS).toISOString().slice(0, 10);
}

/* Epoch ms of midnight at the start of the day, which a clock change may put 23 or 25 hours before the next. */
export function startOfDay(day: string, timeZone: string): number {
    const [year, month, date] = day.split('-').map(Number);

    return zonedTime(year!, month!, date!, 0, 0, timeZone);
}
