import { expect, test } from 'bun:test';
import { drawsImageMime, isDelimitedName } from './file-kind';

test('draws every image type but the ones that need a platform decoder', () => {
    expect(drawsImageMime('image/heic')).toBe(true);
    expect(drawsImageMime('image/tiff')).toBe(false);
    expect(drawsImageMime('application/pdf')).toBe(false);
});

test('a .csv or .tsv in any case is a delimited file', () => {
    expect(isDelimitedName('EXPORT.TSV')).toBe(true);
    expect(isDelimitedName('notes.txt')).toBe(false);
    expect(isDelimitedName('csv')).toBe(false);
});
