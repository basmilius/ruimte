import { stripAnsi } from '@adecore/agents-react/chat';
import { formatNumber } from '@adecore/ui/format';
import i18next from 'i18next';
import { selectionBlock, type SelectionOffer } from '@/chat-offer/selection-to-chat';
import { canvasOfNode } from '@/state/canvas';

/* Well above a stack trace or a failed test run, and still small beside the context of a model. */
export const OUTSIDE_TEXT_MAX = 20_000;
const ADDRESS_MAX = 300;

/*
 * Text Ruimte did not write, such as output or a page, as a block for a chat. The origin is ours and stands above the
 * fence, the text stays inside it without escapes and within a limit. Output keeps its end, where the error is.
 */
export function outsideBlock(origin: string, text: string, keep: 'start' | 'end'): string {
    const clean = stripAnsi(text);

    if (clean.length <= OUTSIDE_TEXT_MAX) {
        return selectionBlock(origin, clean, null);
    }

    const kept = keep === 'start' ? clean.slice(0, OUTSIDE_TEXT_MAX) : clean.slice(-OUTSIDE_TEXT_MAX);

    return selectionBlock(`${origin} ${i18next.t(keep === 'start' ? 'chat:selection.keptStart' : 'chat:selection.keptEnd')}`, kept, null);
}

/* A name on one line, so it cannot break out of the line that says where a text came from. */
export function oneLine(name: string): string {
    return stripAnsi(name).replace(/\s+/g, ' ').trim();
}

export function linesLabel(text: string): string {
    const count = text.replace(/\n+$/, '').split('\n').length;

    return i18next.t('chat:selection.lines', { count, formatted: formatNumber(count) });
}

/* Where a page is, without a login, a query or a fragment, which may hold a token. Only the scheme where the address holds the page itself. */
export function pageAddress(address: string): string {
    if (!URL.canParse(address)) {
        return i18next.t('chat:selection.unknownPage');
    }

    const url = new URL(address);
    const shown = ['http:', 'https:', 'file:'].includes(url.protocol) ? `${url.protocol}//${url.host}${url.pathname}` : url.protocol;

    return shown.length <= ADDRESS_MAX ? shown : `${shown.slice(0, ADDRESS_MAX)}…`;
}

/* A node on a canvas, which gives a new chat its line. A view of its own has none, so a new chat works in `folder`. */
export function sourceOfHost(id: string, folder: string): SelectionOffer['source'] {
    return canvasOfNode(id) === null ? { folder } : { nodeId: id };
}
