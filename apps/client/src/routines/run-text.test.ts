import { expect, test } from 'bun:test';
import { firstParagraph, lastLines } from './run-text';

test('a report is told by its first paragraph, without its title or its marks', () => {
    expect(firstParagraph('# Morning\n\n## Atlas\nThree **commits** on [main](https://example.com).\n\nMore.')).toBe('Three commits on main.');
    expect(firstParagraph('---\ntitle: Morning\n---\n\n- `api` is green\n- docs are not')).toBe('api is green docs are not');
});

test('a report that is only a title says that, and an empty one says nothing', () => {
    expect(firstParagraph('# Nothing changed')).toBe('Nothing changed');
    expect(firstParagraph('\n\n')).toBeNull();
});

test('an output is told by its last lines that say anything', () => {
    expect(lastLines('one\ntwo  \n\n  three\n\n', 2)).toBe('two\n  three');
    expect(lastLines('\n \n', 2)).toBeNull();
});
