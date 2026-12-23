import type { SummarySettings } from '../shared/api';
import { addDays, dayOf } from '../shared/days';

export const DEFAULT_SUMMARY: SummarySettings = { enabled: false, weekday: 5, time: '17:00' };

/** A summary this late is old news, such as after a holiday with the machine off. */
export const LATEST = 3 * 24 * 60 * 60_000;

export function isSummarySettings(value: SummarySettings): boolean {
    return (
        typeof value.enabled === 'boolean' &&
        Number.isInteger(value.weekday) &&
        value.weekday >= 1 &&
        value.weekday <= 7 &&
        /^([01]\d|2[0-3]):[0-5]\d$/.test(value.time)
    );
}

/** The last moment up to `now` that the weekly summary was due, on the clock of the machine. */
export function lastDue({ weekday, time }: SummarySettings, now: number): number {
    const [hours = 0, minutes = 0] = time.split(':').map(Number);
    const today = new Date(now);
    const back = (((today.getDay() + 6) % 7) + 1 - weekday + 7) % 7;
    const dueOn = (daysBack: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - daysBack, hours, minutes).getTime();
    const due = dueOn(back);

    return due <= now ? due : dueOn(back + 7);
}

/** The first of the seven days a summary covers. The day it is due is the last one. */
export function summaryFrom(due: number): string {
    return addDays(dayOf(due), -6);
}
