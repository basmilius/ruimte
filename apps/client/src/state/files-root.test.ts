import { expect, test } from 'bun:test';
import { filesRootOf } from './files-root';

const FOLDER = '/work/atlas';
const LEXER = { path: '/home/.ruimte/worktrees/atlas/lexer', branch: 'lexer' };

test('the files stand in the picked worktree while the machine lists it, and in the project folder otherwise', () => {
    expect(filesRootOf(FOLDER, null, [LEXER])).toEqual({ root: FOLDER, worktree: null });
    expect(filesRootOf(FOLDER, LEXER.path, [LEXER])).toEqual({ root: LEXER.path, worktree: LEXER });
    expect(filesRootOf(FOLDER, LEXER.path, [])).toEqual({ root: FOLDER, worktree: null });
    expect(filesRootOf(FOLDER, LEXER.path, [{ ...LEXER, missing: true }])).toEqual({ root: FOLDER, worktree: null });
});
