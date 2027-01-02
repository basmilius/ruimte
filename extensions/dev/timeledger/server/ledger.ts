import { addDays, dayOf, nextMidnight } from '../shared/days';
import { MINUTE } from '../shared/hours';

export interface Place {
    readonly project: string;
    readonly branch: string | null;
}

export interface Entry extends Place {
    readonly day: string;
    /** Milliseconds of work counted. */
    counted: number;
    /** What the person's correction adds to `counted`, or takes off it. */
    adjusted: number;
}

interface Span {
    readonly place: Place;
    readonly day: string;
    readonly ms: number;
}

/**
 * Divides the time between two moments over the places that were at work, and over the days it runs through. The parts
 * add up to that time exactly, so two projects at once never make more hours than went by.
 */
export function shareOut(from: number, to: number, places: readonly Place[]): Span[] {
    const spans: Span[] = [];
    let start = from;

    while (start < to && places.length > 0) {
        const end = Math.min(to, nextMidnight(start));
        const ms = end - start;
        const day = dayOf(start);

        places.forEach((place, i) => {
            const part = Math.floor((ms * (i + 1)) / places.length) - Math.floor((ms * i) / places.length);

            spans.push({ place, day, ms: part });
        });

        start = end;
    }

    return spans;
}

/** Whole minutes, rounded down so a sum of entries never says more than was worked. */
export function minutesOf(entry: Entry): number {
    return Math.max(0, Math.floor((entry.counted + entry.adjusted) / MINUTE));
}

/** The entries in memory, and which months of them still have to be written. */
export class Ledger {
    readonly #entries = new Map<string, Entry>();
    readonly #dirty = new Set<string>();

    get entries(): Entry[] {
        return [...this.#entries.values()];
    }

    get changed(): boolean {
        return this.#dirty.size > 0;
    }

    /** Takes in what was stored, on top of what was counted before the store answered. */
    merge(stored: readonly Entry[]): void {
        for (const entry of stored) {
            const current = this.#entries.get(keyOf(entry, entry.day));

            if (current === undefined) {
                this.#entries.set(keyOf(entry, entry.day), { ...entry });
            } else {
                current.counted += entry.counted;
                current.adjusted += entry.adjusted;
            }
        }
    }

    count(from: number, to: number, places: readonly Place[]): void {
        for (const { place, day, ms } of shareOut(from, to, places)) {
            this.#entry(place, day).counted += ms;
        }
    }

    /** Null goes back to what was counted. Work that comes after a correction still adds up. */
    correct(place: Place, day: string, minutes: number | null): void {
        const entry = this.#entry(place, day);

        entry.adjusted = minutes === null ? 0 : minutes * MINUTE - entry.counted;
    }

    month(month: string): Entry[] {
        return this.entries.filter((entry) => entry.day.startsWith(month));
    }

    /** The seven days from `from`, by project, branch and day. */
    week(from: string): Entry[] {
        const end = addDays(from, 7);

        return this.entries.filter((entry) => entry.day >= from && entry.day < end);
    }

    /** The months to write, which count as written from here: what changes during the write marks its month again. */
    takeChanged(): string[] {
        const months = [...this.#dirty];

        this.#dirty.clear();

        return months;
    }

    markChanged(month: string): void {
        this.#dirty.add(month);
    }

    #entry(place: Place, day: string): Entry {
        const key = keyOf(place, day);
        const entry = this.#entries.get(key) ?? { project: place.project, branch: place.branch, day, counted: 0, adjusted: 0 };

        this.#entries.set(key, entry);
        this.#dirty.add(day.slice(0, 7));

        return entry;
    }
}

export function keyOf(place: Place, day: string): string {
    return JSON.stringify([place.project, place.branch, day]);
}
