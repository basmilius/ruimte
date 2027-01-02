import { describe, expect, test } from 'bun:test';
import { editBlockOf, type EditGateInput } from '@/surface/panels/edit-gate';

function gate(patch: Partial<EditGateInput>): EditGateInput {
    return {
        path: '/repo/src/a.ts',
        roots: ['/repo', '/home/me/.ruimte/worktrees/repo-feature'],
        large: false,
        plain: false,
        coarse: false,
        ...patch
    };
}

describe('editBlockOf', () => {
    test('offers a file in the project folder or one of its worktrees', () => {
        expect(editBlockOf(gate({}))).toBeNull();
        expect(editBlockOf(gate({ path: '/home/me/.ruimte/worktrees/repo-feature/src/a.ts' }))).toBeNull();
    });

    test('refuses a file outside, including a folder that only starts with the same name', () => {
        expect(editBlockOf(gate({ path: '/elsewhere/a.ts' }))).toBe('outside-project');
        expect(editBlockOf(gate({ path: '/repository/a.ts' }))).toBe('outside-project');
        expect(editBlockOf(gate({ roots: [] }))).toBe('outside-project');
    });

    test('refuses the state of a repository at any level', () => {
        expect(editBlockOf(gate({ path: '/repo/.git/config' }))).toBe('git-state');
        expect(editBlockOf(gate({ path: '/repo/vendor/lib/.git/config' }))).toBe('git-state');
        expect(editBlockOf(gate({ path: '/repo/.gitignore' }))).toBeNull();
    });

    test('refuses the state Ruimte keeps in a project, in a worktree too', () => {
        expect(editBlockOf(gate({ path: '/repo/.ruimte/project.json' }))).toBe('ruimte-state');
        expect(editBlockOf(gate({ path: '/home/me/.ruimte/worktrees/repo-feature/.ruimte/private/project.json' }))).toBe('ruimte-state');
        expect(editBlockOf(gate({ path: '/repo/.ruimteish/a.ts' }))).toBeNull();
        // A person's consoles are files like any other, though they live with the private state.
        expect(editBlockOf(gate({ path: '/repo/.ruimte/private/consoles/shop 1.sql' }))).toBeNull();
        expect(editBlockOf(gate({ path: '/repo/.ruimte/private/consoles' }))).toBe('ruimte-state');
        // So are a design's pages, which the machine takes from a person as well.
        expect(editBlockOf(gate({ path: '/repo/.ruimte/designs/home/index.html' }))).toBeNull();
        expect(editBlockOf(gate({ path: '/repo/.ruimte/private/designs/home/index.html' }))).toBeNull();
    });

    test('refuses a file too large to save, one drawn as plain text, and a finger', () => {
        expect(editBlockOf(gate({ plain: true }))).toBe('plain');
        expect(editBlockOf(gate({ large: true, plain: true }))).toBe('large');
        expect(editBlockOf(gate({ coarse: true }))).toBe('touch');
    });
});
