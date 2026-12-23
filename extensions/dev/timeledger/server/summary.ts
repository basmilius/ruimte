import { settings, unwrap } from '@ruimte/extension/server';
import { addDays, dayOf } from '../shared/days';
import { SUMMARY_DEFAULTS } from '../shared/summary';

export interface SummarySettings {
    enabled: boolean;
    /** 1 for Monday to 7 for Sunday. */
    weekday: number;
    time: string;
}

/** A summary this late is old news, such as after a holiday with the machine off. */
export const LATEST = 3 * 24 * 60 * 60_000;

export async function readSummary(): Promise<SummarySettings> {
    const [enabled, weekday, time] = await Promise.all([settings.get<boolean>('summary'), settings.get<string>('weekday'), settings.get<string>('time')]);

    return {
        enabled: unwrap(enabled) ?? SUMMARY_DEFAULTS.summary,
        weekday: Number(unwrap(weekday) ?? SUMMARY_DEFAULTS.weekday),
        time: unwrap(time) ?? SUMMARY_DEFAULTS.time
    };
}

/** Calls back after the person changed when the summary comes, or whether it does. */
export function watchSummary(listener: () => void): void {
    for (const key of Object.keys(SUMMARY_DEFAULTS)) {
        settings.watch(key, listener);
    }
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
