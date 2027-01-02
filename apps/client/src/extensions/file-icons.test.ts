import { afterAll, afterEach, expect, spyOn, test } from 'bun:test';
import * as ui from '@adecore/ui';
import { addFileIcons } from '@/extensions/file-icons';
import { fileInfoOf, repositoryPathOf } from '@/extensions/file-info';

const overrides = spyOn(ui, 'setFileIconOverride');

afterEach(() => overrides.mockClear());
afterAll(() => {
    overrides.mockRestore();
    ui.setFileIconOverride(null);
});

function iconOf(path: string): string | null {
    return overrides.mock.calls.at(-1)?.[0]?.(path) ?? null;
}

test("keeps another extension's icon for a file extension when one that gave it too goes", () => {
    const removeFirst = addFileIcons('/first.svg', ['csv']);
    const removeSecond = addFileIcons('/second.svg', ['CSV', 'tsv']);

    removeFirst();

    expect(iconOf('data/table.csv')).toBe('/second.svg');

    const removeThird = addFileIcons('/third.svg', ['csv']);

    removeThird();

    expect(iconOf('data/table.csv')).toBe('/second.svg');

    removeSecond();

    expect(iconOf('data/table.csv')).toBeNull();
});

test('has the icons already drawn look again when an extension that gave one goes', () => {
    const remove = addFileIcons('/table.svg', ['csv']);

    overrides.mockClear();
    remove();

    expect(overrides.mock.calls).toEqual([[null]]);
});

test('names a file by what follows the last separator, a backslash too', () => {
    expect(fileInfoOf('C:\\work\\v1.2\\notes', null)).toEqual({ path: null, absolutePath: 'C:\\work\\v1.2\\notes', name: 'notes', extension: '' });
    expect(fileInfoOf('/work/a/Table.CSV', '/work/a')).toEqual({
        path: 'Table.CSV',
        absolutePath: '/work/a/Table.CSV',
        name: 'Table.CSV',
        extension: 'csv'
    });
});

test('names a file and a checkout from the project folder, however the machine writes them, and none outside it', () => {
    expect(fileInfoOf('c:\\Work\\src\\app.ts', 'C:\\Work').path).toBe('src/app.ts');
    expect(fileInfoOf('/work/ab/app.ts', '/work/a').path).toBeNull();
    expect(repositoryPathOf('/work/a/packages/ui', '/work/a')).toBe('packages/ui');
    expect(repositoryPathOf('/work', '/work/a')).toBe('.');
    expect(repositoryPathOf('/work/b', '/work/a')).toBeNull();
});
