import { describe, expect, test } from 'bun:test';
import type { Terminal } from '@xterm/xterm';
import { terminalFileLinks } from '@/terminal/file-links';

interface FakeCell {
    chars: string;
    width: number;
}

/* A wide glyph is written as its character followed by a `\0`, which stands for the zero-width cell xterm keeps behind it. */
function cellsOf(text: string): FakeCell[] {
    const cells: FakeCell[] = [];

    for (const glyph of text) {
        if (glyph === '\0') {
            cells.push({ chars: '', width: 0 });
        } else {
            cells.push({ chars: glyph === '\u0001' ? '' : glyph, width: /[一-鿿]/.test(glyph) ? 2 : 1 });
        }
    }

    return cells;
}

function fakeTerminal(rows: Array<{ text: string; wrapped?: boolean }>, cols: number): Terminal {
    const lines = rows.map((row) => ({ cells: cellsOf(row.text), isWrapped: row.wrapped === true }));

    const buffer = {
        getNullCell: () => ({
            chars: '',
            width: 1,
            getChars() {
                return this.chars;
            },
            getWidth() {
                return this.width;
            }
        }),
        getLine: (y: number) => {
            const line = lines[y];

            if (!line) {
                return undefined;
            }

            return {
                isWrapped: line.isWrapped,
                getCell: (x: number, reuse?: { chars: string; width: number }) => {
                    const cell = line.cells[x] ?? { chars: '', width: 1 };

                    if (!reuse) {
                        return undefined;
                    }

                    reuse.chars = cell.chars;
                    reuse.width = cell.width;

                    return reuse;
                }
            };
        }
    };

    return { cols, buffer: { active: buffer } } as unknown as Terminal;
}

/* The link texts and positions of one row, in the order the terminal would draw them. */
function linksOf(text: string, row = 1): Array<{ text: string; path: string; line?: number; column?: number; from: number; to: number }> {
    const term = fakeTerminal([{ text }], 200);

    return terminalFileLinks(term, row, '/repo', 'local').map((link) => ({
        text: link.text,
        path: link.ref.path,
        ...(link.ref.line === undefined ? {} : { line: link.ref.line }),
        ...(link.ref.column === undefined ? {} : { column: link.ref.column }),
        from: link.range.start.x,
        to: link.range.end.x
    }));
}

describe('terminalFileLinks', () => {
    test('a path with a line and a column is one link at the cells it occupies', () => {
        expect(linksOf('error in src/main.ts:12:5 today')).toEqual([
            { text: 'src/main.ts:12:5', path: '/repo/src/main.ts', line: 12, column: 5, from: 10, to: 25 }
        ]);
    });

    test.each([
        ['src/app.ts(12,5): error TS2304', 'src/app.ts(12,5)', '/repo/src/app.ts', 12, 5],
        ['src/my file.ts(3,1): error TS2304', 'src/my file.ts(3,1)', '/repo/src/my file.ts', 3, 1],
        ['file.cpp(12): error C2065', 'file.cpp(12)', '/repo/file.cpp', 12, undefined],
        ['  File "x.py", line 12, in main', 'File "x.py", line 12', '/repo/x.py', 12, undefined],
        ['  File "/a/my dir/x.py", line 12', 'File "/a/my dir/x.py", line 12', '/a/my dir/x.py', 12, undefined],
        ['Fatal error: Boom in /var/www/x.php on line 12', 'in /var/www/x.php on line 12', '/var/www/x.php', 12, undefined],
        ['    at /path/file.js:10:5', '/path/file.js:10:5', '/path/file.js', 10, 5],
        ['    at fn (/path/file.js:10:5)', '/path/file.js:10:5', '/path/file.js', 10, 5],
        ['    at fn (file:///path/file.js:10:5)', 'file:///path/file.js:10:5', '/path/file.js', 10, 5],
        ['see file:///abs/path/x.ts:12', 'file:///abs/path/x.ts:12', '/abs/path/x.ts', 12, undefined],
        ['link src/a.ts#L10C5-L20C3 here', 'src/a.ts#L10C5-L20C3', '/repo/src/a.ts', 10, 5],
        ['src/foo.ts:const x = 1', 'src/foo.ts', '/repo/src/foo.ts', undefined, undefined],
        ['src/foo.ts:12:const x = 1', 'src/foo.ts:12', '/repo/src/foo.ts', 12, undefined]
    ])('%s', (line, text, path, lineNumber, column) => {
        const links = linksOf(line);

        expect(links).toHaveLength(1);
        expect(links[0]?.text).toBe(text);
        expect(links[0]?.path).toBe(path);
        expect(links[0]?.line).toBe(lineNumber);
        expect(links[0]?.column).toBe(column);
    });

    test('a Node frame keeps its parentheses out of the link', () => {
        const [link] = linksOf('    at fn (/path/file.js:10:5)');

        expect(link).toEqual({ text: '/path/file.js:10:5', path: '/path/file.js', line: 10, column: 5, from: 12, to: 29 });
    });

    test('grep output links the path alone', () => {
        expect(linksOf('src/foo.ts:const x = 1')).toEqual([{ text: 'src/foo.ts', path: '/repo/src/foo.ts', from: 1, to: 10 }]);
    });

    test('a Python frame is one link, not the quoted path next to a line number', () => {
        expect(linksOf('File "x.py", line 12')).toEqual([{ text: 'File "x.py", line 12', path: '/repo/x.py', line: 12, from: 1, to: 20 }]);
    });

    test.each(['call fn(2) and then go on', 'it ran in the end on line 3', 'version 1.2 is out', 'Files: the rest (see above)', 'a:b and c:d', 'wait, what?'])(
        'prose stays text, %s',
        (line) => {
            expect(linksOf(line)).toEqual([]);
        }
    );

    test('dotfiles and extensionless files are links', () => {
        expect(linksOf('M .gitignore, .env.example and Pipfile').map((link) => link.path)).toEqual(['/repo/.gitignore', '/repo/.env.example', '/repo/Pipfile']);
    });

    test.each([
        ['    at fn (/Users/me/My Project/a.js:10:5)', '/Users/me/My Project/a.js:10:5', '/Users/me/My Project/a.js', 10],
        ['    at fn (C:\\Program Files (x86)\\app\\a.js:10:5)', 'C:\\Program Files (x86)\\app\\a.js:10:5', 'C:\\Program Files (x86)\\app\\a.js', 10],
        ['[src/a.ts:5] unused variable', 'src/a.ts:5', '/repo/src/a.ts', 5],
        ['{src/a.ts:5},', 'src/a.ts:5', '/repo/src/a.ts', 5]
    ])('a location in brackets is one link without them, %s', (line, text, path, lineNumber) => {
        expect(linksOf(line).map((link) => ({ text: link.text, path: link.path, line: link.line }))).toEqual([{ text, path, line: lineNumber }]);
    });

    test('two locations in one pair of parentheses are not one path', () => {
        expect(linksOf('(/a/b.ts:3, /c/d.ts:4)').at(-1)).toMatchObject({ text: '/c/d.ts:4', path: '/c/d.ts', line: 4 });
    });

    test('a folder named in brackets keeps them', () => {
        expect(linksOf('app/[id]/page.tsx:3 and [id]/page.tsx').map((link) => link.path)).toEqual(['/repo/app/[id]/page.tsx', '/repo/[id]/page.tsx']);
    });

    test.each([
        ['--- a/src/foo.ts', ['/repo/src/foo.ts']],
        ['+++ b/src/foo.ts', ['/repo/src/foo.ts']],
        ['diff --git a/src/foo.ts b/src/foo.ts', ['/repo/src/foo.ts', '/repo/src/foo.ts']],
        ['open a/src/foo.ts', ['/repo/a/src/foo.ts']]
    ])('only a diff header drops its a/ and b/, %s', (line, paths) => {
        expect(linksOf(line).map((link) => link.path)).toEqual(paths);
    });

    test('a long wrapped line is read around the row under the pointer alone', () => {
        const cols = 80;
        const text = 'src/a.ts '.repeat(5000);
        const rows = Array.from({ length: Math.ceil(text.length / cols) }, (_, y) => ({ text: text.slice(y * cols, (y + 1) * cols), wrapped: y > 0 }));
        const term = fakeTerminal(rows, cols);
        const read = new Set<number>();
        const getLine = term.buffer.active.getLine;
        term.buffer.active.getLine = (y) => {
            const line = getLine(y);

            return (
                line &&
                ({
                    isWrapped: line.isWrapped,
                    getCell: (x, reuse) => {
                        read.add(y);

                        return line.getCell(x, reuse);
                    }
                } as typeof line)
            );
        };

        const links = terminalFileLinks(term, 300, '/repo', 'local');

        expect(links.length).toBeGreaterThan(5);
        expect(links.every((link) => link.ref.path === '/repo/src/a.ts')).toBe(true);
        expect(read.size).toBeLessThan(100);
    });

    test('a link wrapped over two rows belongs to both of them', () => {
        const term = fakeTerminal([{ text: 'see apps/client/sr' }, { text: 'c/main.ts:7', wrapped: true }], 18);

        for (const row of [1, 2]) {
            const [link] = terminalFileLinks(term, row, '/repo', 'local');

            expect(link?.ref).toEqual({ path: '/repo/apps/client/src/main.ts', line: 7, directory: false, endpointId: 'local' });
            expect(link?.range).toEqual({ start: { x: 5, y: 1 }, end: { x: 11, y: 2 } });
        }
    });

    test('a link on the other row of a wrapped line is not drawn on a row it does not touch', () => {
        const term = fakeTerminal([{ text: 'src/a.ts:1 and then some more words' }, { text: 'tail words', wrapped: true }], 36);

        expect(terminalFileLinks(term, 2, '/repo', 'local')).toEqual([]);
        expect(terminalFileLinks(term, 1, '/repo', 'local')).toHaveLength(1);
    });

    test('a wide glyph takes one cell of text and two columns, and the empty cell a wrap leaves is skipped', () => {
        const term = fakeTerminal([{ text: '中\0 src/a.ts:3' }], 20);
        const [link] = terminalFileLinks(term, 1, '/repo', 'local');

        expect(link?.range).toEqual({ start: { x: 4, y: 1 }, end: { x: 13, y: 1 } });

        const wrapped = fakeTerminal([{ text: `ab${' '.repeat(17)}\u0001` }, { text: '中\0 src/a.ts:3', wrapped: true }], 20);
        const [afterWrap] = terminalFileLinks(wrapped, 2, '/repo', 'local');

        expect(afterWrap?.text).toBe('src/a.ts:3');
        expect(afterWrap?.range).toEqual({ start: { x: 4, y: 2 }, end: { x: 13, y: 2 } });
    });
});
