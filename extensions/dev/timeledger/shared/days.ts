const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** A day as `YYYY-MM-DD`, on the calendar of the computer this runs on. */
export function dayOf(at: number): string {
    const date = new Date(at);
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');

    return `${date.getFullYear()}-${month}-${day}`;
}

export function isDay(value: unknown): value is string {
    return typeof value === 'string' && DAY_PATTERN.test(value) && !Number.isNaN(Date.parse(value)) && addDays(value, 0) === value;
}

/** Counts on the UTC calendar, where no day is 23 or 25 hours long. */
export function addDays(day: string, count: number): string {
    const date = new Date(`${day}T00:00:00Z`);

    date.setUTCDate(date.getUTCDate() + count);

    return date.toISOString().slice(0, 10);
}

export function mondayOf(day: string): string {
    const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();

    return addDays(day, -((weekday + 6) % 7));
}

/** Noon of the day where this runs, so a formatter that takes a moment names the right day in every zone. */
export function noonOf(day: string): Date {
    const [year = 0, month = 1, date = 1] = day.split('-').map(Number);

    return new Date(year, month - 1, date, 12);
}

/** The first moment of the next day on the local clock. */
export function nextMidnight(at: number): number {
    const date = new Date(at);

    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime();
}
