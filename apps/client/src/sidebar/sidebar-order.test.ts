import { describe, expect, test } from 'bun:test';
import { foldedProjects, moveInOrder, movableKeys, placeSeparators, separatorKey, withNewProjects } from '../project/sidebar-projects';

describe('moveInOrder', () => {
    test('moves a project among the ones on screen', () => {
        expect(moveInOrder(['a', 'b', 'c'], ['a', 'b', 'c'], 'c', 0)).toEqual(['c', 'a', 'b']);
    });

    test('keeps the place of a project that is closed, so it comes back there', () => {
        // `x` is closed: it stays between `a` and `b` whatever moves around it.
        expect(moveInOrder(['a', 'x', 'b', 'c'], ['a', 'b', 'c'], 'c', 1)).toEqual(['a', 'x', 'c', 'b']);
        expect(moveInOrder(['a', 'x', 'b', 'c'], ['a', 'b', 'c'], 'a', 2)).toEqual(['x', 'b', 'c', 'a']);
    });

    test('clamps a place past either end', () => {
        expect(moveInOrder(['a', 'b'], ['a', 'b'], 'a', 9)).toEqual(['b', 'a']);
        expect(moveInOrder(['a', 'b'], ['a', 'b'], 'b', -3)).toEqual(['b', 'a']);
    });
});

describe('placeSeparators', () => {
    const line = { id: 'line', label: '', folded: false };
    const work = { id: 'work', label: 'Work', folded: false };

    test('puts a separator before the next project on screen', () => {
        const places = placeSeparators(['a', separatorKey('work'), 'b'], ['a', 'b'], [work]);
        expect(places).toEqual({ before: { b: [work] }, trailing: [] });
        expect(movableKeys(['a', 'b'], places)).toEqual(['a', separatorKey('work'), 'b']);
    });

    test('a separator over a closed project stays over the next one that is open', () => {
        const places = placeSeparators([separatorKey('line'), 'x', 'a'], ['a'], [line]);
        expect(places.before).toEqual({ a: [line] });
    });

    test('a separator after the last project trails, and one that is gone shows nowhere', () => {
        const places = placeSeparators(['a', separatorKey('gone'), separatorKey('line')], ['a'], [line]);
        expect(places).toEqual({ before: {}, trailing: [line] });
        expect(movableKeys(['a'], places)).toEqual(['a', separatorKey('line')]);
    });
});

describe('foldedProjects', () => {
    test('a folded heading hides the projects up to the next separator', () => {
        const separators = [
            { id: 'work', label: 'Work', folded: true },
            { id: 'line', label: '', folded: false }
        ];
        const movable = ['a', separatorKey('work'), 'b', 'c', separatorKey('line'), 'd'];
        expect([...foldedProjects(movable, separators)]).toEqual(['b', 'c']);
    });

    test('a bare line hides nothing, whatever it says it is', () => {
        expect(foldedProjects([separatorKey('line'), 'a'], [{ id: 'line', label: '', folded: true }]).size).toBe(0);
    });
});

describe('withNewProjects', () => {
    const work = { id: 'work', label: 'Work', folded: true };
    const old = { id: 'old', label: 'Old', folded: true };
    const line = { id: 'line', label: '', folded: true };

    test('a new project goes last, also under a heading that is open or a bare line', () => {
        expect(withNewProjects(['a', separatorKey('work'), 'b'], ['new'], [{ ...work, folded: false }])).toEqual(['a', separatorKey('work'), 'b', 'new']);
        expect(withNewProjects([separatorKey('work'), 'a', separatorKey('line')], ['new'], [work, line])).toEqual([
            separatorKey('work'),
            'a',
            separatorKey('line'),
            'new'
        ]);
    });

    test('it goes above the folded headings at the bottom, and everything else keeps its order', () => {
        const order = ['a', separatorKey('work'), 'b', separatorKey('gone'), separatorKey('old'), 'closed'];

        expect(withNewProjects(order, ['new', 'newer'], [work, old])).toEqual(['a', 'new', 'newer', ...order.slice(1)]);
        expect(withNewProjects(order.slice(1), ['new'], [work, old])).toEqual(['new', ...order.slice(1)]);
    });
});
