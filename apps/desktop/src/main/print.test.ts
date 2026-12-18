import { describe, expect, test } from 'bun:test';
import { parsePrintToPdfOptions } from './print';

describe('parsePrintToPdfOptions', () => {
    test('keeps a known page size and the two choices, and drops what else the page sent', () => {
        expect(parsePrintToPdfOptions({ pageSize: 'Letter', landscape: true, margins: 'none', scale: 3 })).toEqual({
            pageSize: 'Letter',
            landscape: true,
            margins: 'none'
        });
        expect(parsePrintToPdfOptions({ pageSize: 'A4', landscape: 'yes', margins: 'wide' })).toEqual({ pageSize: 'A4', landscape: false, margins: 'default' });
    });

    test('refuses a page size it does not know', () => {
        expect(() => parsePrintToPdfOptions({ pageSize: 'Tabloid' })).toThrow('No page size Tabloid');
        expect(() => parsePrintToPdfOptions(null)).toThrow('No page size undefined');
    });
});
