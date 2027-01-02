import { storage, unwrap } from '@ruimte/extension/server';
import type { Entry, Ledger } from './ledger';

const HOURS = 'hours.';

/** Keeps the ledger as one value per month, so a write stays small after years of work. */
export class LedgerStore {
    readonly #ledger: Ledger;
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
        const months = unwrap(await storage.machine.keys()).filter((key) => key.startsWith(HOURS));
        const stored = await Promise.all(months.map(async (key) => unwrap(await storage.machine.get<Entry[]>(key)) ?? []));

        this.#ledger.merge(stored.flat());
    }

    async #write(): Promise<void> {
        await this.load();

        const changed = this.#ledger.takeChanged();

        try {
            for (const month of changed) {
                unwrap(await storage.machine.set(`${HOURS}${month}`, this.#ledger.month(month)));
            }
        } catch (e) {
            changed.forEach((month) => this.#ledger.markChanged(month));

            throw e;
        }
    }
}
