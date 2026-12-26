import { z } from 'zod';

/*
 * Anonymous usage statistics: a machine counts per UTC day and sends each finished day once. Nothing in a
 * day names a person, a machine or a project: no ids, no keys, no names, no paths, only counts from a fixed list.
 */

// A machine sends at most the last seven finished days it missed; one day more absorbs a slow clock.
export const USAGE_MAX_DAYS_PER_BATCH = 7;

// Well above a heavy day of one machine, so only a broken or forged counter meets it. A machine clamps before it sends.
export const USAGE_MAX_COUNT = 100_000;
export const USAGE_MAX_STARTUP_MS = 600_000;

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const WEEK_PATTERN = /^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/;
const DAY_MS = 86_400_000;

function isCalendarDate(text: string): boolean {
    const day = new Date(`${text}T00:00:00Z`);
    return DATE_PATTERN.test(text) && !Number.isNaN(day.getTime()) && day.toISOString().startsWith(text);
}

export function usageDateOf(time: number): string {
    return new Date(time).toISOString().slice(0, 10);
}

/* The ISO 8601 week of a UTC day, as `YYYY-Www`: weeks start on Monday and week 1 holds the year's first Thursday. */
export function isoWeekOf(date: string): string {
    const day = new Date(`${date}T00:00:00Z`);
    const weekday = (day.getUTCDay() + 6) % 7;
    const thursday = new Date(day.getTime() + (3 - weekday) * DAY_MS);
    const year = thursday.getUTCFullYear();
    const week = Math.floor((thursday.getTime() - Date.UTC(year, 0, 1)) / (7 * DAY_MS)) + 1;
    return `${year}-W${String(week).padStart(2, '0')}`;
}

/* What describes a day and the machine it is of, in the report of a daemon and of the desktop app alike. */
export const USAGE_DAY_DESCRIPTION = {
    // The UTC day the counts are of, finished before it is sent.
    date: z.string().refine(isCalendarDate, 'Expected a UTC day as YYYY-MM-DD'),
    version: z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}(-[0-9A-Za-z.-]{1,32})?$/, 'Expected a release version'),
    platform: z.enum(['darwin', 'linux', 'win32', 'other']),
    arch: z.enum(['arm64', 'x64', 'other']),
    launcher: z.enum(['service', 'desktop', 'standalone']),
    signedIn: z.boolean(),
    // The machine's first active day of this ISO week or this UTC calendar month, so a sum of either is the active machines in it.
    firstThisWeek: z.boolean(),
    firstThisMonth: z.boolean(),
    // The ISO week of the machine's first day with Ruimte, for retention.
    cohortWeek: z.string().regex(WEEK_PATTERN, 'Expected an ISO week as YYYY-Www')
};

/* A cohort week after the day itself is a clock or a counter that is off. */
export function usageCohortProblem(day: { date: string; cohortWeek: string }): boolean {
    return isCalendarDate(day.date) && WEEK_PATTERN.test(day.cohortWeek) && day.cohortWeek > isoWeekOf(day.date);
}
