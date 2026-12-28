import { expect, test } from 'bun:test';
import { cleanAddresses, PageErrorLog, PageErrorsSchema } from './page-errors.ts';

test('an address in an error keeps where it points and loses its login, query and fragment', () => {
    const cases = [
        ['at https://shop.test/app.js?v=9f&token=abc:12:5', 'at https://shop.test/app.js:12:5'],
        ['GET https://bas:secret@shop.test:8080/orders/1?key=abc#top failed', 'GET https://shop.test:8080/orders/1 failed'],
        ['at load (http://[::1]:5173/src/main.ts:4:2)', 'at load (http://[::1]:5173/src/main.ts:4:2)'],
        ['blob:https://shop.test/1#x and data:text/html;base64,c2VjcmV0', 'blob:https://shop.test/1 and data:'],
        ["fetch('/api/orders?token=abc') is not ready", "fetch('/api/orders') is not ready"],
        ['Is this ready? yes=no', 'Is this ready? yes=no']
    ];

    for (const [text, clean] of cases) {
        expect(cleanAddresses(text!)).toBe(clean!);
    }
});

test('the same error counts once with how often it came, and a new document starts over', () => {
    const log = new PageErrorLog(1);
    log.add('error', 'Boom', 'http://localhost/app.js?v=1:3', 2);
    log.add('error', 'Boom', 'http://localhost/app.js?v=2:3', 5);
    log.add('warning', 'Boom', null, 6);

    expect(log.read()).toEqual({
        since: 1,
        errors: 2,
        warnings: 1,
        entries: [
            { level: 'error', text: 'Boom', source: 'http://localhost/app.js:3', count: 2, at: 5 },
            { level: 'warning', text: 'Boom', count: 1, at: 6 }
        ]
    });

    log.clear(9);
    expect(log.read()).toEqual({ since: 9, errors: 0, warnings: 0, entries: [] });
});

test('a page that never stops keeps its first errors, within what the wire takes, and warnings leave them room', () => {
    const log = new PageErrorLog(0);

    for (let i = 0; i < 400; i += 1) {
        log.add('warning', `warning ${i}`, null, i);
    }

    log.add('error', `First ${'x'.repeat(50_000)}`, 'y'.repeat(5_000), 1);

    const read = log.read();
    expect(PageErrorsSchema.safeParse(read).success).toBe(true);
    expect(read.warnings).toBe(400);
    expect(read.entries[0]!.text).toBe('warning 0');
    expect(read.entries.at(-1)).toMatchObject({ level: 'error' });
    expect(read.entries).toHaveLength(51);
});
