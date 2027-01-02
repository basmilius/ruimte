import { expect, test } from 'bun:test';
import { isRepositoryState } from './project-state.ts';

test('knows the state of git and of Ruimte at any level, in any case', () => {
    for (const path of ['.git', 'src/.GIT/config', '.Ruimte/private/project.json', 'src/.ruimte/project.json', '../.ruimte', '../.git/config']) {
        expect({ path, closed: isRepositoryState(path, 'linux') }).toEqual({ path, closed: true });
    }

    for (const path of ['.gitignore', 'git/config', 'src/ruimte/project.json']) {
        expect({ path, closed: isRepositoryState(path, 'linux') }).toEqual({ path, closed: false });
    }
});

test('sees through what Windows takes for the same name, and only there', () => {
    for (const path of ['.git./config', '.git /config', '.git::$INDEX_ALLOCATION/config', 'GIT~1/config', '.ruimte. ./project.json', 'RUIMTE~2/project.json']) {
        expect({ path, windows: isRepositoryState(path, 'win32'), linux: isRepositoryState(path, 'linux') }).toEqual({ path, windows: true, linux: false });
    }

    expect(['../src/a.ts', './a', 'git~x', 'a~1'].map((path) => isRepositoryState(path, 'win32'))).toEqual([false, false, false, false]);
});
