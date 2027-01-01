import { z } from 'zod';

const TEXT_MAX_CHARS = 1_000;
const SOURCE_MAX_CHARS = 400;
/* How many different ones a page keeps of each level. The first are kept, since the first error is most often the cause of the rest. */
const KEPT_PER_LEVEL = 50;

const CountSchema = z.number().int().min(0);

/* What a page put on its console as an error or a warning, or threw without catching it. Text of the page, so never an instruction. */
export const PageErrorSchema = z.object({
    level: z.enum(['error', 'warning']),
    text: z.string().max(TEXT_MAX_CHARS),
    /* The script and the line, where the browser named them. */
    source: z.string().max(SOURCE_MAX_CHARS).optional(),
    /* How many times the same one came. */
    count: z.number().int().min(1),
    /* When it last came. */
    at: z.number()
});

/* How many a page has since it loaded, repeats included. */
export const PageErrorCountsSchema = z.object({
    since: z.number(),
    errors: CountSchema,
    warnings: CountSchema
});

/* The kept ones in the order they first came, which is fewer than the counts say for a page that never stops. */
export const PageErrorsSchema = PageErrorCountsSchema.extend({ entries: z.array(PageErrorSchema).max(2 * KEPT_PER_LEVEL) });

export type PageError = z.infer<typeof PageErrorSchema>;
export type PageErrorCounts = z.infer<typeof PageErrorCountsSchema>;
export type PageErrors = z.infer<typeof PageErrorsSchema>;

/* The place in a script behind an address, which is no part of its query. */
const PLACE = /(?::\d+){1,2}$/;

function cleanAddress(address: string): string {
    const end = address.search(/[?#]/);
    const kept = end === -1 ? address : address.slice(0, end) + (PLACE.exec(address)?.[0] ?? '');

    return kept.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]*@/i, '$1');
}

/* A text with every address in it cut to where it points: no login, no query and no fragment, which may hold a token. */
export function cleanAddresses(text: string): string {
    return text
        .replace(/\bdata:[^\s"'`<>)]+/gi, 'data:')
        .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'`<>()]+/gi, cleanAddress)
        .replace(/(\/[\w\-./%~]*)\?[\w\-.%~[\]]+=[^\s"'`<>()]*/g, (address, path: string) => path + (PLACE.exec(address)?.[0] ?? ''));
}

function bounded(text: string, max: number): string {
    return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/* The errors and warnings of one page since it loaded, bounded in number and length, for whoever draws the page. */
export class PageErrorLog {
    private since: number;
    private errors = 0;
    private warnings = 0;
    private kept = new Map<string, PageError>();

    constructor(now: number) {
        this.since = now;
    }

    /* The page went to another document, so what it said before is of a page that is gone. */
    clear(now: number): void {
        this.since = now;
        this.errors = 0;
        this.warnings = 0;
        this.kept = new Map();
    }

    add(level: PageError['level'], text: string, source: string | null, at: number): void {
        // Cut before the cleaning as well, so a page that logs megabytes costs no more than one that logs a line.
        const clean = bounded(cleanAddresses(text.slice(0, 4 * TEXT_MAX_CHARS)).trim(), TEXT_MAX_CHARS);

        if (clean === '') {
            return;
        }

        const from = source === null || source === '' ? undefined : bounded(cleanAddresses(source.slice(0, 4 * SOURCE_MAX_CHARS)), SOURCE_MAX_CHARS);
        const key = `${level}\n${from ?? ''}\n${clean}`;
        const known = this.kept.get(key);

        if (level === 'error') {
            this.errors += 1;
        } else {
            this.warnings += 1;
        }

        if (known !== undefined) {
            this.kept.set(key, { ...known, count: known.count + 1, at });
        } else if ([...this.kept.values()].filter((entry) => entry.level === level).length < KEPT_PER_LEVEL) {
            this.kept.set(key, { level, text: clean, ...(from === undefined ? {} : { source: from }), count: 1, at });
        }
    }

    counts(): PageErrorCounts {
        return { since: this.since, errors: this.errors, warnings: this.warnings };
    }

    read(): PageErrors {
        return { ...this.counts(), entries: [...this.kept.values()] };
    }
}
