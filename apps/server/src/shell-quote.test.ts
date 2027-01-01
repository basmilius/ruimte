import { expect, test } from 'bun:test';
import { shellQuote } from './shell-quote.ts';

test('leaves a safe word bare and quotes anything a shell would read', () => {
    expect(shellQuote('com.example.app')).toBe('com.example.app');
    expect(shellQuote('')).toBe("''");
    expect(shellQuote('$HOME')).toBe("'$HOME'");
    expect(shellQuote("https://ruimte.app/?a=1&b='2'")).toBe("'https://ruimte.app/?a=1&b='\\''2'\\'''");
});
