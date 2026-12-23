import { storage, unwrap } from '@ruimte/extension/server';
import type { Entry, Ledger } from './ledger';

/** The months there are, since storage cannot list its keys. */
const MONTHS = 'months';

/** Keeps the ledger as one value per month, so a write stays small after years of work. */
export class LedgerStore {
    readonly #ledger: Ledger;
    readonly #months = new Set<string>();
    #loading: Promise<void> | null = null;
    #saving: Promise<void> = Promise.resolve();

    constructor(ledger: Ledger) {
        this.#ledger = ledger;
    }

    /** Reads the ledger once. A read that failed is tried again by the next caller, and until then nothing is written. */
    load(): Promise<void> {
        this.#loading ??= this.#read().catch((e: unknown) => {
            this.#loading = null;

            throw e;
        });

        return this.#loading;
    }

    /** Writes what changed, one write after another. */
    save(): Promise<void> {
        const saving = this.#saving.then(() => this.#write());

        this.#saving = saving.catch(() => undefined);

        return saving;
    }

    async #read(): Promise<void> {
        const months = unwrap(await storage.machine.get<string[]>(MONTHS)) ?? [];
        const stored = await Promise.all(months.map(async (month) => unwrap(await storage.machine.get<Entry[]>(keyOfMonth(month))) ?? []));

        months.forEach((month) => this.#months.add(month));
        this.#ledger.merge(stored.flat());
    }

    async #write(): Promise<void> {
        await this.load();

        const changed = this.#ledger.takeChanged();

        try {
            // The list goes first: a month in it without a value reads as empty, one that is not in it would be lost.
            if (changed.some((month) => !this.#months.has(month))) {
                const months = [...new Set([...this.#months, ...changed])].sort();

                unwrap(await storage.machine.set(MONTHS, months));
                months.forEach((month) => this.#months.add(month));
            }

            for (const month of changed) {
                unwrap(await storage.machine.set(keyOfMonth(month), this.#ledger.month(month)));
            }
        } catch (e) {
            changed.forEach((month) => this.#ledger.markChanged(month));

            throw e;
        }
    }
}

function keyOfMonth(month: string): string {
    return `hours.${month}`;
}
