import { expect, test } from 'bun:test';
import { isProjectState, isRepositoryState } from './project-state.ts';

test('knows the state of git at any level and that of Ruimte at the top of the project, in any case', () => {
    expect(['.git', 'src/.GIT/config', '.Ruimte/private/project.json'].map((path) => isProjectState(path, 'linux'))).toEqual([true, true, true]);
    expect(['src/.ruimte/project.json', '.gitignore', 'git/config'].map((path) => isProjectState(path, 'linux'))).toEqual([false, false, false]);
    expect(['src/.ruimte/project.json', '../.ruimte', '../.git/config'].map((path) => isRepositoryState(path, 'linux'))).toEqual([true, true, true]);
});

test('sees through what Windows takes for the same name, and only there', () => {
    for (const path of ['.git./config', '.git /config', '.git::$INDEX_ALLOCATION/config', 'GIT~1/config', '.ruimte. ./project.json', 'RUIMTE~2/project.json']) {
        expect({ path, windows: isProjectState(path, 'win32'), linux: isProjectState(path, 'linux') }).toEqual({ path, windows: true, linux: false });
    }

    expect(['../src/a.ts', './a', 'git~x', 'a~1'].map((path) => isProjectState(path, 'win32'))).toEqual([false, false, false, false]);
});
