import { describe, expect, test } from 'bun:test';

export type Random = () => number;

/* mulberry32: small, and the same numbers for the same seed everywhere. */
export function random(seed: number): Random {
    let state = seed >>> 0;

    return () => {
        state = (state + 0x6d2b79f5) >>> 0;

        let mixed = Math.imul(state ^ (state >>> 15), 1 | state);

        mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

        return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
    };
}

export function pick<Value>(next: Random, values: readonly Value[]): Value {
    return values[Math.floor(next() * values.length)] as Value;
}

/* One test per `batch` of seeds. `sequence` answers what went wrong under its seed, and `RUIMTE_SEED=<seed>` runs that one alone. */
export function describeSeeded(name: string, count: number, batch: number, sequence: (seed: number) => Promise<string[]>): void {
    const only = process.env.RUIMTE_SEED === undefined ? null : Number(process.env.RUIMTE_SEED);
    const batches = only === null ? Array.from({ length: Math.ceil(count / batch) }, (_, index) => index * batch) : [only];

    describe(name, () => {
        test.each(batches)('keeps its invariants from seed %i on', async (first) => {
            const failures: string[] = [];

            for (let seed = first; seed < first + (only === null ? batch : 1); seed++) {
                failures.push(...(await sequence(seed)));
            }

            expect(failures).toEqual([]);
        });
    });
}
