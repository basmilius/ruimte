export interface Declaration {
    readonly kind: 'test' | 'suite';
    readonly name: string;
    readonly line: number;
}

/** A call such as `test('adds'`, `it.skip("adds"` or `test.each(rows)('adds %s'`, with its name on the same or the next line. */
const CALL = /^[ \t]*(test|it|describe)(?:\.\w+)*(?:\([^'"`\n]*\))?\(\s*(['"`])((?:\\[\s\S]|(?!\2)[^\\])*)\2/gm;

export function declarationsIn(text: string): Declaration[] {
    let line = 1;
    let from = 0;

    return [...text.matchAll(CALL)].map((match) => {
        line += text.slice(from, match.index).split('\n').length - 1;
        from = match.index;

        return {
            kind: match[1] === 'describe' ? 'suite' : 'test',
            name: (match[3] ?? '').replace(/\\(['"`\\])/g, '$1'),
            line
        };
    });
}

/** The test or suite a line belongs to: the last one that starts at or above it. */
export function declarationAt(text: string, line: number): Declaration | null {
    return declarationsIn(text).findLast((declaration) => declaration.line <= line) ?? null;
}

/** Where a test is now, since a file moves on after a run. Of tests with one name, the one nearest to where it was. */
export function lineOfTest(text: string, name: string, line: number | null): number | null {
    const distance = (declaration: Declaration) => Math.abs(declaration.line - (line ?? 1));

    const [nearest] = declarationsIn(text)
        .filter((declaration) => declaration.kind === 'test' && declaration.name === name)
        .toSorted((left, right) => distance(left) - distance(right));

    return nearest?.line ?? line;
}
