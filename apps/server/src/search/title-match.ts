import { escapeRegExp } from '../escape-reg-exp.ts';

export interface TitleMatch {
    snippet: string;
    matchStart: number;
    matchLength: number;
}

/* Finds the query in one line of plain text, whatever the case and with any run of white space as one space. */
export function titleMatcher(query: string): (title: string) => TitleMatch | null {
    const pattern = new RegExp(escapeRegExp(query.trim().replace(/\s+/g, ' ')), 'i');

    return (title) => {
        const snippet = title.replace(/\s+/g, ' ');
        const found = pattern.exec(snippet);

        // A query of white space alone is an empty pattern, which stands in every line.
        return found === null || found[0] === '' ? null : { snippet, matchStart: found.index, matchLength: found[0].length };
    };
}

/* A hit on something the line does not show. */
export function unmarked(title: string): TitleMatch {
    return { snippet: title, matchStart: 0, matchLength: 0 };
}
