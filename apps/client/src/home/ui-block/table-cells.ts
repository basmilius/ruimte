import type { UiTableColumn } from '@adecore/agents-react/chat/ui';
import type { UiProps, UiTone } from '@adecore/intelligent-ui';
import { formatBytes, formatDuration, formatMoment, formatPercent, formatRounded, labelCollator } from '@adecore/ui/format';

export type TableRow = UiProps<'Table'>['rows'][number];

export interface TableCell {
    /* What the cell reads as; empty draws nothing. */
    text: string;
    /* What a column sorts by. */
    order: number | string | null;
}

export interface TableOrder {
    key: string;
    descending: boolean;
}

/* What a row carries for its link and its project mark, which nobody reads as a column. */
const CARRIED = new Set(['url', 'projectId']);
const NUMERIC = new Set<UiTableColumn['as']>(['number', 'bytes', 'duration', 'percent']);
const INITIALS = new Set(['ci', 'cli', 'cpu', 'id', 'pr', 'url']);
const EMPTY: TableCell = { text: '', order: null };

/* The furthest a JavaScript Date reaches from the epoch either way, in milliseconds. */
const DATE_RANGE = 8.64e15;

/* The states the sources of Home answer with, so a card whose agent named no tones still tells them apart. */
const STATE_TONES: Readonly<Record<string, UiTone>> = {
    waiting: 'warning',
    working: 'info',
    running: 'info',
    failed: 'danger',
    passed: 'success'
};

/* A key as a head reads it: `resetsAt` becomes "Resets at". */
export function headOf(key: string): string {
    const words = key
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .split(/[\s_-]+/)
        .filter((word) => word !== '')
        .map((word) => (INITIALS.has(word.toLowerCase()) ? word.toUpperCase() : word.toLowerCase()));
    const text = words.join(' ');

    return text === '' ? key : text[0]!.toUpperCase() + text.slice(1);
}

/* The columns as Home draws them: readable heads, and the number of a pull request as the name it is. */
export function homeColumns(columns: readonly UiTableColumn[], rows: readonly TableRow[], declared: boolean): UiTableColumn[] {
    const linked = rows.some((row) => linkOf(row) !== null);

    return columns
        .filter((column) => declared || !CARRIED.has(column.key))
        .map((column) => ({
            ...column,
            title: column.title === column.key ? headOf(column.key) : column.title,
            as: isReference(column, linked) ? 'text' : column.key === 'state' && column.as === 'text' ? 'tag' : column.as
        }));
}

function isReference(column: UiTableColumn, linked: boolean): boolean {
    return linked && column.key === 'number';
}

export function isNumeric(column: UiTableColumn): boolean {
    return NUMERIC.has(column.as);
}

/* The web page a row is about, or null. */
export function linkOf(row: TableRow): string | null {
    const { url } = row;

    return typeof url === 'string' && /^https?:\/\//i.test(url) ? url : null;
}

/*
 * The column that takes the room the others leave: the title or the name of a row, else the text column with the
 * most to say. Null for a table without words.
 */
export function widestColumn(columns: readonly UiTableColumn[], rows: readonly TableRow[]): string | null {
    const texts = columns.filter((column) => column.as === 'text' && column.check !== true);
    const named = texts.find(({ key }) => key === 'title') ?? texts.find(({ key }) => key === 'name');

    if (named !== undefined) {
        return named.key;
    }

    const lengthOf = ({ key }: UiTableColumn): number => Math.max(0, ...rows.map((row) => plainText(row[key]).length));

    return texts.toSorted((left, right) => lengthOf(right) - lengthOf(left))[0]?.key ?? null;
}

export function toneOf(text: string, column: UiTableColumn): UiTone {
    if (column.tones !== undefined) {
        return Object.hasOwn(column.tones, text) ? column.tones[text]! : 'neutral';
    }

    return column.key === 'state' && Object.hasOwn(STATE_TONES, text) ? STATE_TONES[text]! : 'neutral';
}

function plainText(value: unknown): string {
    if (value === undefined || value === null) {
        return '';
    }

    return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

function numberOf(value: unknown): number | null {
    const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN;

    return Number.isFinite(number) ? number : null;
}

function numberText(value: number, { as, unit }: UiTableColumn): string {
    switch (as) {
        case 'bytes':
            return formatBytes(value);
        case 'duration':
            return formatDuration(value);
        case 'percent':
            return formatPercent(value);
        default: {
            const text = formatRounded(value, 2);

            return unit === undefined || unit === '' ? text : unit === '%' ? `${text}%` : `${text} ${unit}`;
        }
    }
}

/* What one cell shows. A value the kind of its column cannot read stands as it was written. */
export function cellOf(row: TableRow, column: UiTableColumn): TableCell {
    const value: unknown = row[column.key];
    const text = plainText(value);

    if (text === '') {
        return EMPTY;
    }

    if (isNumeric(column)) {
        const number = numberOf(value);

        return number === null ? { text, order: text } : { text: numberText(number, column), order: number };
    }

    if (column.as === 'date') {
        const at = typeof value === 'number' ? value : Date.parse(text);

        return Number.isFinite(at) && Math.abs(at) <= DATE_RANGE ? { text: formatMoment(at), order: at } : { text, order: text };
    }

    if (column.key === 'number' && typeof value === 'number' && linkOf(row) !== null) {
        return { text: `#${value}`, order: value };
    }

    return { text, order: typeof value === 'number' ? value : text };
}

/* What `sort` on a Table asks for: a column key, with ` desc` behind it for the largest first. */
export function askedOrder(sort: string | undefined, columns: readonly UiTableColumn[]): TableOrder | null {
    const [, key, direction] = /^\s*(.*?)(?:\s+(asc|desc))?\s*$/i.exec(sort ?? '') ?? [];

    return key !== undefined && columns.some((column) => column.key === key) ? { key, descending: direction?.toLowerCase() === 'desc' } : null;
}

/*
 * The places of the rows in the order of one column, so a row keeps the index it has in the data. A number stands
 * before text and an empty cell last in either direction, and equal rows keep their order.
 */
export function placesOf(rows: readonly TableRow[], columns: readonly UiTableColumn[], order: TableOrder | null): number[] {
    const column = columns.find(({ key }) => key === order?.key);

    if (order === null || column === undefined) {
        return rows.map((_, index) => index);
    }

    const collator = labelCollator();
    const direction = order.descending ? -1 : 1;
    const rank = (value: number | string | null): number => (value === null ? 2 : typeof value === 'string' ? 1 : 0);

    const compare = (left: number | string | null, right: number | string | null): number => {
        if (typeof left === 'number' && typeof right === 'number') {
            return direction * (left - right);
        }

        if (typeof left === 'string' && typeof right === 'string') {
            return direction * collator.compare(left, right);
        }

        return rank(left) - rank(right);
    };

    return rows
        .map((row, index) => ({ index, value: cellOf(row, column).order }))
        .sort((left, right) => compare(left.value, right.value) || left.index - right.index)
        .map(({ index }) => index);
}
