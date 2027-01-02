/*
 * What `.use()` of a server method reads, kept by what was asked, for the client host and the test host alike. An answer that is
 * asked again stays until the new one is there, so a surface never falls back to its loading state over something a person types in.
 */

/* How long an answer nobody has on screen any more counts as read: long enough for a surface that draws anew in another place. */
const LEFT_MS = 1000;
/* The same for one no surface had on screen yet: one that waits for a second answer reads the first again once both are in. */
const AWAITED_MS = 60_000;
/* The answers nobody reads that are kept, the ones read last, so a search box does not fill the memory with every word typed in it. */
const UNREAD_KEPT = 50;

interface Kept<Answer> {
    /* Null only until the first ask, which follows at once. */
    answer: Promise<Answer> | null;
    /* Whether `answer` settled, so a surface can go on showing it. */
    settled: boolean;
    /* Asked again once a surface reads it. */
    stale: boolean;
    /* The ask that is on its way, whose answer takes the place of `answer`; one before it is ignored. */
    asking: Promise<Answer> | null;
    /* The components that have it on screen. */
    readers: number;
    /* While none has: until when it still counts as read. */
    readUntil: number;
}

/* What one drawing of a component read, and `hold` once it is on screen, which answers what lets go of it. */
export interface AnswerReader<Answer> {
    read(key: string, ask: () => Promise<Answer>): Promise<Answer>;
    hold(): () => void;
}

export class KeptAnswers<Answer> {
    private readonly kept = new Map<string, Kept<Answer>>();
    private readonly changed: () => void;
    private readonly now: () => number;

    /* `changed` draws the surfaces that read an answer again. */
    constructor(changed: () => void, now: () => number = Date.now) {
        this.changed = changed;
        this.now = now;
    }

    /* For one drawing of a component. What it reads while it is on screen, such as in a child that draws by itself, is held at once. */
    reader(): AnswerReader<Answer> {
        const read = new Set<string>();
        const held = new Set<Kept<Answer>>();
        let onScreen = false;

        const hold = (key: string): void => {
            const kept = this.kept.get(key);

            if (kept !== undefined && !held.has(kept)) {
                held.add(kept);
                kept.readers += 1;
            }
        };

        return {
            read: (key, ask) => {
                const answer = this.read(key, ask);

                read.add(key);

                if (onScreen) {
                    hold(key);
                }

                return answer;
            },
            hold: () => {
                onScreen = true;
                read.forEach(hold);

                return () => {
                    onScreen = false;

                    for (const kept of held) {
                        kept.readers -= 1;
                        kept.readUntil = this.now() + LEFT_MS;
                    }

                    held.clear();
                };
            }
        };
    }

    /* The promise React's `use` reads: the answer that is there, or the first one on its way. One that lay unread is asked again. */
    private read(key: string, ask: () => Promise<Answer>): Promise<Answer> {
        const kept = this.kept.get(key) ?? { answer: null, settled: false, stale: true, asking: null, readers: 0, readUntil: 0 };

        // The last one in the map is the one read last.
        this.kept.delete(key);
        this.kept.set(key, kept);
        this.forget();

        if (kept.settled && kept.asking === null && this.isUnread(kept)) {
            kept.stale = true;
        }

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

    private isUnread(kept: Kept<Answer>): boolean {
        return kept.readers === 0 && this.now() > kept.readUntil;
    }

    private forget(): void {
        const unread = [...this.kept].filter(([, kept]) => kept.settled && kept.asking === null && this.isUnread(kept));

        for (const [key] of unread.slice(0, -UNREAD_KEPT)) {
            this.kept.delete(key);
        }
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
        kept.readUntil = this.now() + AWAITED_MS;

        if (replaces) {
            this.changed();
        }
    }
}
