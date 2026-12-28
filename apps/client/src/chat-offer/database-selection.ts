import type { DatabaseSelection } from '@adecore/database';
import { formatNumber } from '@adecore/ui/format';
import i18next from 'i18next';
import { oneLine, outsideBlock } from '@/chat-offer/outside-text';
import { offerSelection } from '@/chat-offer/selection-to-chat';
import { useProject } from '@/state/project';
import { toastFailure } from '@/state/toasts';
import { keyOf } from '@/surface/shortcut-overrides';

const ROWS_MAX = 200;
// A query stands above its rows, which need the room.
const SQL_MAX = 2_000;

type RowSelection = Extract<DatabaseSelection, { kind: 'rows' }>;

function connectionOf({ connection }: DatabaseSelection): string {
    // Only its name: the rest of a connection says where the server is and how to sign in.
    return oneLine(connection.name) || i18next.t('databases:console.untitled');
}

async function rowsOffer(selection: RowSelection): Promise<{ block: string; label: string }> {
    const { origin, rowCount } = selection;
    const connection = connectionOf(selection);
    const count = { count: rowCount, formatted: formatNumber(rowCount) };
    const rows =
        rowCount > ROWS_MAX ? i18next.t('databases:toChat.firstRows', { ...count, shown: formatNumber(ROWS_MAX) }) : i18next.t('databases:toChat.rows', count);
    const { text: cells, previews } = await selection.text('csv', { maxRows: ROWS_MAX });
    const text = previews === 0 ? cells : `${cells}\n\n${i18next.t('databases:toChat.cutOff', { count: previews, formatted: formatNumber(previews) })}`;

    if (origin.kind === 'table') {
        const table = oneLine(`${origin.schema}.${origin.table}`);

        return {
            block: outsideBlock(i18next.t('databases:toChat.table', { table, connection, rows }), text, 'start'),
            label: i18next.t('chat:selection.linesOf', { lines: rows, name: oneLine(origin.table) })
        };
    }

    const sql = origin.sql.length > SQL_MAX ? `${origin.sql.slice(0, SQL_MAX)}…` : origin.sql;

    return {
        block: outsideBlock(i18next.t('databases:toChat.result', { connection, rows }), `${sql}\n\n${text}`, 'start'),
        label: i18next.t('chat:selection.linesOf', { lines: rows, name: connection })
    };
}

/* Selected rows as CSV, or a query that failed with what the database said, for the draft of a chat. No node holds them, so a new chat works in the project folder. */
export async function offerDatabaseSelection(selection: DatabaseSelection, anchor: Element): Promise<void> {
    const folder = useProject.getState().current?.folder;
    const { left, bottom } = anchor.getBoundingClientRect();
    const focused = document.activeElement;

    if (folder === undefined) {
        return;
    }

    try {
        const offer =
            selection.kind === 'rows'
                ? await rowsOffer(selection)
                : {
                      // The error first, since a long query loses its end.
                      block: outsideBlock(
                          i18next.t('databases:toChat.failedQuery', { connection: connectionOf(selection) }),
                          `${selection.message}${selection.sqlState === undefined ? '' : ` (SQLSTATE ${selection.sqlState})`}\n\n${selection.sql}`,
                          'start'
                      ),
                      label: i18next.t('databases:toChat.failedQueryLabel', { connection: connectionOf(selection) })
                  };

        // Reading long values can take a moment, in which the window may have gone to another project.
        if (useProject.getState().current?.folder !== folder) {
            return;
        }

        offerSelection(
            {
                ...offer,
                source: { folder },
                shortcut: keyOf('selectionToChat'),
                returnFocus: () => {
                    if (focused instanceof HTMLElement) {
                        focused.focus();
                    }
                }
            },
            { x: left, y: bottom }
        );
    } catch (error) {
        toastFailure(i18next.t('databases:toChat.failed'), error);
    }
}
