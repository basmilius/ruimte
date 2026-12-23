/*
 * What `.use()` of a server method reads, kept by what was asked, for the client host and the test host alike. An answer that is
 * asked again stays until the new one is there, so a surface never falls back to its loading state over something a person types in.
 */

interface Kept<Answer> {
    /* Null only until the first ask, which follows at once. */
    answer: Promise<Answer> | null;
    /* Whether `answer` settled, so a surface can go on showing it. */
    settled: boolean;
    /* Asked again once a surface reads it. */
    stale: boolean;
    /* The ask that is on its way, whose answer takes the place of `answer`; one before it is ignored. */
    asking: Promise<Answer> | null;
}

export class KeptAnswers<Answer> {
    private readonly kept = new Map<string, Kept<Answer>>();
    private readonly changed: () => void;

    /* `changed` draws the surfaces that read an answer again. */
    constructor(changed: () => void) {
        this.changed = changed;
    }

    /* The promise React's `use` reads: the answer that is there, or the first one on its way. */
    read(key: string, ask: () => Promise<Answer>): Promise<Answer> {
        const kept = this.kept.get(key) ?? { answer: null, settled: false, stale: true, asking: null };

        this.kept.set(key, kept);

        if (kept.answer !== null && !kept.stale) {
            return kept.answer;
        }

        const asking = ask();

        void this.settle(kept, asking);

        return kept.answer ?? asking;
    }

    /* Asks again now, and settles once the answer is there. Nothing for a key nobody read. */
    async reload(key: string, ask: () => Promise<Answer>): Promise<void> {
        const kept = this.kept.get(key);

        if (kept !== undefined) {
            await this.settle(kept, ask());
        }
    }

    /* Has every answer asked again by the surface that reads it next. */
    drop(): void {
        if (this.kept.size === 0) {
            return;
        }

        for (const kept of this.kept.values()) {
            kept.stale = true;
        }

        this.changed();
    }

    /* Whether an answer is on its way that takes the place of one on screen. */
    isAsking(): boolean {
        return [...this.kept.values()].some((kept) => kept.asking !== null);
    }

    private async settle(kept: Kept<Answer>, asking: Promise<Answer>): Promise<void> {
        kept.stale = false;
        kept.asking = asking;

        if (!kept.settled) {
            kept.answer = asking;
        }

        try {
            const value = await asking;

            // How React itself marks a promise it read, without which it would suspend for a moment on one that has settled.
            Object.assign(asking, { status: 'fulfilled', value });
        } catch (reason) {
            Object.assign(asking, { status: 'rejected', reason });
        }

        if (kept.asking !== asking) {
            return;
        }

        const replaces = kept.answer !== asking;

        kept.answer = asking;
        kept.settled = true;
        kept.asking = null;

        if (replaces) {
            this.changed();
        }
    }
}
