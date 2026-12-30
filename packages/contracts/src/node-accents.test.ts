import { describe, expect, test } from 'bun:test';
import { accentStrengthOf, NODE_ACCENT_NAMES, nodeColorOf, nodeColorPatch, notePaperOf } from './node-accents.ts';
import { ProjectNodeSchema, StandaloneNodeSchema } from './project.ts';

describe('notePaperOf', () => {
    test('reads the four old papers as the accent of their name, and gray as the neutral paper', () => {
        expect(['yellow', 'green', 'blue', 'pink', 'gray'].map((color) => notePaperOf({ color }))).toEqual(['yellow', 'green', 'blue', 'pink', 'neutral']);
    });

    test('takes every accent as the paper of a note without an old paper', () => {
        for (const accent of NODE_ACCENT_NAMES) {
            expect(notePaperOf({ accent })).toBe(accent);
        }
    });

    test('keeps the old paper over an accent, so a project looks as it did', () => {
        expect(notePaperOf({ color: 'green', accent: 'red' })).toBe('green');
        expect(notePaperOf({ color: 'gray', accent: 'teal' })).toBe('neutral');
    });

    test('counts no name it does not know, and gives the default paper without either', () => {
        expect(notePaperOf({ color: 'chartreuse', accent: 'teal' })).toBe('teal');
        expect(notePaperOf({ color: 'chartreuse', accent: '#ff0000' })).toBeNull();
        expect(notePaperOf({ color: 'constructor' })).toBeNull();
        expect(notePaperOf({})).toBeNull();
    });
});

describe('nodeColorOf', () => {
    test('is the paper of a note and the accent of every other node', () => {
        expect(nodeColorOf({ kind: 'note', color: 'blue', accent: 'red' })).toBe('blue');
        expect(nodeColorOf({ kind: 'terminal', color: 'blue', accent: 'red' })).toBe('red');
        expect(nodeColorOf({ kind: 'chat', accent: 'nope' })).toBeNull();
    });
});

describe('nodeColorPatch', () => {
    test('takes the old paper off a note with every pick, none too', () => {
        expect(nodeColorPatch({ kind: 'note' }, 'teal')).toEqual({ accent: 'teal', color: undefined });
        expect(nodeColorPatch({ kind: 'note' }, null)).toEqual({ accent: undefined, color: undefined });
    });

    test('leaves a color key alone on any node that is not a note', () => {
        expect(nodeColorPatch({ kind: 'terminal' }, 'teal')).toEqual({ accent: 'teal' });
        expect('color' in nodeColorPatch({ kind: 'terminal' }, null)).toBe(false);
    });

    test('writes bold and never quiet, and keeps the strength a node has when none is named', () => {
        const bold = { kind: 'chat', accentStrength: 'bold' };
        expect(nodeColorPatch({ kind: 'chat' }, 'teal', 'bold')).toEqual({ accent: 'teal', accentStrength: 'bold' });
        expect(nodeColorPatch(bold, 'teal', 'quiet')).toEqual({ accent: 'teal', accentStrength: undefined });
        expect(nodeColorPatch(bold, 'red')).toEqual({ accent: 'red', accentStrength: 'bold' });
        expect(nodeColorPatch(bold, null, 'bold')).toEqual({ accent: undefined, accentStrength: undefined });
    });

    test('writes no strength on a note or a group', () => {
        expect('accentStrength' in nodeColorPatch({ kind: 'note' }, 'teal', 'bold')).toBe(false);
        expect('accentStrength' in nodeColorPatch({ kind: 'group' }, 'teal', 'bold')).toBe(false);
    });
});

describe('the stored strength', () => {
    // A release from before the field keeps it as an unknown key, which it writes last.
    test('stands last on a node and on a view of one, so an older release writes the same bytes', () => {
        const node = {
            id: 'a',
            kind: 'design',
            title: 'a',
            x: 0,
            y: 0,
            w: 1,
            h: 1,
            accentStrength: 'bold',
            accent: 'blue',
            artifact: { id: 'b' },
            chats: [{}]
        };
        expect(Object.keys(ProjectNodeSchema.parse(node)).at(-1)).toBe('accentStrength');
        expect(Object.keys(StandaloneNodeSchema.parse({ accentStrength: 'bold', accent: 'blue', artifact: { id: 'b' } })).at(-1)).toBe('accentStrength');
    });
});

describe('accentStrengthOf', () => {
    test('is quiet for a node from before the field, and for a strength this version does not know', () => {
        expect(accentStrengthOf({ kind: 'chat', accent: 'blue' })).toBe('quiet');
        expect(accentStrengthOf({ kind: 'chat', accent: 'blue', accentStrength: 'neon' })).toBe('quiet');
    });

    test('is bold only on a colored node that takes a strength', () => {
        expect(accentStrengthOf({ kind: 'chat', accent: 'blue', accentStrength: 'bold' })).toBe('bold');
        expect(accentStrengthOf({ kind: 'chat', accentStrength: 'bold' })).toBe('quiet');
        expect(accentStrengthOf({ kind: 'note', accent: 'blue', accentStrength: 'bold' })).toBe('quiet');
        expect(accentStrengthOf({ kind: 'group', accent: 'blue', accentStrength: 'bold' })).toBe('quiet');
    });
});
