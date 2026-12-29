import { uiTableColumns, type UiRenderContext, type UiTableColumn } from '@adecore/agents-react/chat/ui';
import type { UiProps, UiTone, UiViewNode } from '@adecore/intelligent-ui';
import { Button, Icon, ScrollArea, Skeleton, Tooltip } from '@adecore/ui';
import { formatNumber } from '@adecore/ui/format';
import clsx from 'clsx';
import { ArrowDown, ArrowUp, Check, CircleDashed, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { askedOrder, cellOf, homeColumns, isNumeric, linkOf, placesOf, toneOf, widestColumn, type TableOrder, type TableRow } from './table-cells';

/* Rows shown before a person asks for all of them. */
const SHOWN_ROWS = 50;

const TONE_DOT: Readonly<Record<UiTone, string>> = {
    neutral: 'bg-text-faint',
    info: 'bg-status-running',
    success: 'bg-positive',
    warning: 'bg-status-needs-you',
    danger: 'bg-status-error'
};

/* Only what asks for a person colors its word too. */
const TONE_WORD: Readonly<Record<UiTone, string>> = {
    neutral: 'text-text-muted',
    info: 'text-text-muted',
    success: 'text-text-muted',
    warning: 'font-medium text-status-needs-you',
    danger: 'font-medium text-status-error'
};

const MARKS = {
    yes: { icon: Check, look: 'text-positive' },
    partly: { icon: CircleDashed, look: 'text-status-needs-you' },
    no: { icon: X, look: 'text-text-muted' }
} as const;

function markOf(value: unknown): { mark: keyof typeof MARKS; words: string } | null {
    if (typeof value === 'boolean') {
        return { mark: value ? 'yes' : 'no', words: '' };
    }

    const [, mark, words = ''] = typeof value === 'string' ? (/^\s*(yes|partly|no)\s*(?:[:,]\s*(.*?)\s*)?$/i.exec(value) ?? []) : [];

    return mark === undefined ? null : { mark: mark.toLowerCase() as keyof typeof MARKS, words };
}

function MarkCell({ mark, words }: { mark: keyof typeof MARKS; words: string }) {
    const { t } = useTranslation('agent-chat');

    return (
        <span className="inline-flex items-center gap-1.5 text-text-muted">
            <Icon icon={MARKS[mark].icon} size={14} className={clsx('shrink-0', MARKS[mark].look)} />
            <span className="sr-only">{t(`blocks.table.${mark}`)}</span>
            {words}
        </span>
    );
}

interface CellProps {
    row: TableRow;
    column: UiTableColumn;
    /* The column that takes the room the others leave. */
    wide: boolean;
    projectMark?(projectId: string): ReactNode;
    openUrl?(url: string): void;
}

function Cell({ row, column, wide, projectMark, openUrl }: CellProps) {
    const { text } = cellOf(row, column);
    const mark = column.check === true ? markOf(row[column.key]) : null;

    if (mark !== null) {
        return <MarkCell {...mark} />;
    }

    if (text === '') {
        return null;
    }

    if (column.as === 'tag') {
        const tone = toneOf(text, column);

        return (
            <span className={clsx('inline-flex items-center gap-2', TONE_WORD[tone])}>
                <span aria-hidden className={clsx('size-2 shrink-0 rounded-full', TONE_DOT[tone])} />
                <span className="inline-block first-letter:uppercase">{text}</span>
            </span>
        );
    }

    if (column.as === 'file') {
        return <span className="font-mono text-code">{text}</span>;
    }

    if (column.key === 'project' && typeof row.projectId === 'string') {
        return (
            <span className="flex items-center gap-1.5">
                {projectMark?.(row.projectId)}
                {text}
            </span>
        );
    }

    if (!wide) {
        return isNumeric(column) || column.as === 'date' ? text : <span className="block max-w-48 truncate">{text}</span>;
    }

    const url = linkOf(row);

    if (url === null || openUrl === undefined) {
        // A title is known by its first words; other text loses its point when it is cut.
        return column.key === 'title' || column.key === 'name' ? <span className="line-clamp-2">{text}</span> : text;
    }

    return (
        <Tooltip label={text}>
            {/* The press reaches over the whole row, which the row holds in place. */}
            <button
                type="button"
                className="block w-full cursor-pointer truncate rounded-sm text-left group-hover/row:underline group-hover/row:underline-offset-2 after:absolute after:inset-0"
                onClick={() => openUrl(url)}
            >
                {text}
            </button>
        </Tooltip>
    );
}

function cellLook(column: UiTableColumn, wide: boolean): string {
    return clsx(
        'pr-4 align-top last:pr-0',
        isNumeric(column) ? 'text-right' : 'text-left',
        wide ? 'w-full max-w-0 min-w-40 wrap-break-word whitespace-normal' : 'whitespace-nowrap'
    );
}

interface HomeTableProps {
    node: UiViewNode<UiProps<'Table'>>;
    context: UiRenderContext;
    projectMark?(projectId: string): ReactNode;
}

/*
 * A table on a card of Home: one line per row, in line with the title of the card. A row that names a web page opens
 * it. It stands in for the table of a chat, whose rows are drawn for a block with a border of its own.
 */
export function HomeTable({ node, context, projectMark }: HomeTableProps) {
    const { t } = useTranslation(['home', 'agent-chat']);
    const [all, setAll] = useState(false);
    const [picked, setPicked] = useState<TableOrder | null>(null);
    const { rows, note, total, sort } = node.props;
    const declared = node.children.some((child) => child.type === 'Column');
    const columns = homeColumns(uiTableColumns(node), rows, declared);
    const reading = context.live?.state === 'reading' && context.liveNode?.(node.id) !== undefined;

    if (rows.length === 0) {
        return reading ? (
            <div aria-busy className="flex flex-col gap-2.5 px-0.5 py-1">
                <Skeleton className="w-4/5" />
                <Skeleton className="w-3/5" />
            </div>
        ) : (
            <p className="px-0.5 text-text-muted">{t('table.empty')}</p>
        );
    }

    const wide = widestColumn(columns, rows);
    const order = picked !== null && columns.some(({ key }) => key === picked.key) ? picked : askedOrder(sort, columns);
    const places = placesOf(rows, columns, order);
    const shown = all ? places : places.slice(0, SHOWN_ROWS);

    const noteOf = (row: TableRow): string => {
        const value = note === undefined ? undefined : row[note];

        return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
    };

    return (
        <div className="flex flex-col items-start gap-2 px-0.5">
            {/* A wheel at the end of the table goes on to the page. */}
            <ScrollArea axis="both" className="-my-1 max-h-80 w-full" viewportClassName="overscroll-y-auto">
                <table
                    aria-label={t('agent-chat:blocks.table.label', { columns: columns.map(({ title }) => title).join(', ') })}
                    className="w-full border-separate border-spacing-0 tabular-nums"
                >
                    <thead className="sticky top-0 z-1 bg-surface-raised">
                        <tr>
                            {columns.map((column) => {
                                const descending = order?.key === column.key ? order.descending : null;

                                return (
                                    <th
                                        key={column.key}
                                        scope="col"
                                        aria-sort={descending === null ? undefined : descending ? 'descending' : 'ascending'}
                                        className={clsx(
                                            cellLook(column, column.key === wide),
                                            'border-b border-border pb-1.5 text-2xs font-normal text-text-muted'
                                        )}
                                    >
                                        <button
                                            type="button"
                                            className={clsx(
                                                'inline-flex items-center gap-1 rounded-sm whitespace-nowrap hover:text-text',
                                                descending !== null && 'text-text',
                                                isNumeric(column) && 'flex-row-reverse'
                                            )}
                                            onClick={() => setPicked({ key: column.key, descending: descending === false })}
                                        >
                                            {column.title}
                                            {descending !== null && <Icon icon={descending ? ArrowDown : ArrowUp} size={12} className="shrink-0" />}
                                        </button>
                                    </th>
                                );
                            })}
                        </tr>
                    </thead>
                    <tbody>
                        {shown.map((index) => {
                            const row = rows[index]!;
                            const said = noteOf(row);

                            return (
                                <tr key={index} className="group/row relative">
                                    {columns.map((column, at) => (
                                        <td
                                            key={column.key}
                                            className={clsx(
                                                cellLook(column, column.key === wide),
                                                'border-b border-border-soft py-2 group-last/row:border-b-0',
                                                column.key === wide || isNumeric(column) || column.key === 'project' ? 'text-text' : 'text-text-muted'
                                            )}
                                        >
                                            <Cell row={row} column={column} wide={column.key === wide} projectMark={projectMark} openUrl={context.openUrl} />
                                            {at === 0 && said !== '' && <div className="text-2xs text-text-muted">{said}</div>}
                                        </td>
                                    ))}
                                </tr>
                            );
                        })}
                    </tbody>
                    {total !== undefined && (
                        <tfoot>
                            <tr>
                                {columns.map((column) => (
                                    <td
                                        key={column.key}
                                        className={clsx(cellLook(column, column.key === wide), 'border-t border-border-strong pt-2 font-medium text-text')}
                                    >
                                        <Cell row={total} column={column} wide={column.key === wide} />
                                    </td>
                                ))}
                            </tr>
                        </tfoot>
                    )}
                </table>
            </ScrollArea>
            {!all && rows.length > SHOWN_ROWS && (
                <Button size="xs" variant="secondary" onClick={() => setAll(true)}>
                    {t('agent-chat:blocks.table.showAll', { total: formatNumber(rows.length) })}
                </Button>
            )}
        </div>
    );
}
