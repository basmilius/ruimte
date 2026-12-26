import { clipText } from '@ruimte/contracts';

/* What the client's menu over a page and the shell's native one over an editable field do alike with a selection. */

const LABEL_CHARS = 24;

export function webSearchUrl(selection: string): string {
    return `https://www.google.com/search?q=${encodeURIComponent(selection)}`;
}

export function selectionLabel(selection: string): string {
    const line = selection.trim().replace(/\s+/g, ' ');

    return line.length > LABEL_CHARS ? `${clipText(line, LABEL_CHARS)}…` : line;
}
