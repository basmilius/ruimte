/* Case and accents fold away, so "e" finds "é" and a capital in the query changes nothing. */
function fold(text: string): string {
    return text
        .normalize('NFD')
        .replace(/\p{Diacritic}/gu, '')
        .toLowerCase();
}

/* The words of a query, folded; none for a query of spaces. */
export function searchTerms(query: string): string[] {
    return fold(query).split(/\s+/).filter(Boolean);
}

/* Whether the texts together hold every term. A query without terms finds nothing. */
export function holdsTerms(terms: readonly string[], ...texts: string[]): boolean {
    const haystack = fold(texts.join(' '));

    return terms.length > 0 && terms.every((term) => haystack.includes(term));
}
