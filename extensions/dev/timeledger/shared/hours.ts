export const MINUTE = 60_000;
export const DAY_MINUTES = 24 * 60;

/** Whole minutes as hours and minutes, such as `7:05`. */
export function clockOf(minutes: number): string {
    return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
}

/** Reads `1:30`, `1.5`, `1,5`, `90m`, `2h` and `1h 30m` as minutes. Null for anything else and for more than a day. */
export function minutesIn(text: string): number | null {
    const minutes = readMinutes(text.trim().toLowerCase());

    return minutes === null || minutes > DAY_MINUTES ? null : minutes;
}

function readMinutes(text: string): number | null {
    const clock = /^(\d{1,2}):([0-5]\d)$/.exec(text);

    if (clock !== null) {
        return Number(clock[1]) * 60 + Number(clock[2]);
    }

    const decimal = /^(\d{1,2}(?:[.,]\d+)?)\s*[hu]?$/.exec(text);

    if (decimal !== null) {
        return Math.round(Number(decimal[1]?.replace(',', '.')) * 60);
    }

    const units = /^(?:(\d{1,2})\s*[hu]\s*)?(\d{1,4})\s*m(?:in)?$/.exec(text);

    return units === null ? null : Number(units[1] ?? 0) * 60 + Number(units[2]);
}
