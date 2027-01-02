/* One argument for a POSIX shell, in quotes whatever it holds. */
export function shellQuoteAlways(value: string): string {
    return `'${value.replaceAll("'", `'\\''`)}'`;
}

/* One argument for a POSIX shell; a word no shell reads anything into stays as it is. */
export function shellQuote(value: string): string {
    return /^[\w@%+=:,./-]+$/.test(value) ? value : shellQuoteAlways(value);
}
