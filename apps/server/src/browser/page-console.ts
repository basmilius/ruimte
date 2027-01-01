import type { PageError } from '@ruimte/contracts';

/* What Chrome says of an exception nobody caught, as far as it is read here. */
export interface ThrownException {
    exceptionDetails?: {
        text?: string;
        url?: string;
        lineNumber?: number;
        exception?: { description?: string; value?: unknown };
    };
}

/* A line the browser itself puts on the console of a page, such as a request the page may not make. */
export interface BrowserLogEntry {
    entry?: { source?: string; level?: string; text?: string; url?: string; lineNumber?: number };
}

interface ConsoleLine {
    level: PageError['level'];
    text: string;
    source: string | null;
}

/* The words Bun hands over for the kind of a console call. */
const LEVELS: Readonly<Record<string, PageError['level']>> = { error: 'error', assert: 'error', warn: 'warning', warning: 'warning' };

function textOf(value: unknown): string {
    if (typeof value !== 'object' || value === null) {
        return String(value);
    }

    const { description, type } = value as { description?: unknown; type?: unknown };

    return typeof description === 'string' ? description : typeof type === 'string' ? type : 'object';
}

/* The arguments as the console writes them: `%s` and its kin in the first one take the ones after it, which is how React warns. */
function consoleText([first, ...rest]: readonly unknown[]): string {
    if (typeof first !== 'string') {
        return first === undefined ? '' : [first, ...rest].map(textOf).join(' ');
    }

    const left = [...rest];
    const filled = first.replace(/%([sdifoOc%])/g, (mark, kind: string) => {
        if (kind === '%') {
            return '%';
        }

        if (left.length === 0) {
            return mark;
        }

        const value = left.shift();

        return kind === 'c' ? '' : textOf(value);
    });

    return [filled, ...left.map(textOf)].join(' ');
}

function placeOf(url: string | undefined, lineNumber: number | undefined): string | null {
    return url ? `${url}${lineNumber === undefined ? '' : `:${lineNumber + 1}`}` : null;
}

export function consoleLine(type: string, args: readonly unknown[]): ConsoleLine | null {
    const level = LEVELS[type];

    return level === undefined ? null : { level, text: consoleText(args), source: null };
}

export function thrownLine({ exceptionDetails: details }: ThrownException): ConsoleLine {
    const thrown = details?.exception?.description?.split('\n', 1)[0] ?? (details?.exception?.value === undefined ? '' : String(details.exception.value));

    return { level: 'error', text: `${details?.text ?? 'Uncaught'} ${thrown}`.trim(), source: placeOf(details?.url, details?.lineNumber) };
}

/* A request that failed is left out: that is what the network does and not what the page says. */
export function browserLine({ entry }: BrowserLogEntry): ConsoleLine | null {
    const level = LEVELS[entry?.level ?? ''];

    return level === undefined || entry?.source === 'network' ? null : { level, text: entry?.text ?? '', source: placeOf(entry?.url, entry?.lineNumber) };
}
