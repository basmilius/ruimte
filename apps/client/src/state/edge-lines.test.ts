import { describe, expect, test } from 'bun:test';
import type { Edge } from '@/state/canvas';
import { canLink, edgeLines, textRect } from './edge-lines';

function edge(id: string, from: string, to: string, label?: string): Edge {
    return { id, from, to, ...(label === undefined ? {} : { label }) };
}

describe('edgeLines', () => {
    test('two edges between the same nodes are one line with both of their ids', () => {
        const lines = edgeLines([edge('e1', 'a', 'b'), edge('e2', 'b', 'a')]);
        expect(lines).toHaveLength(1);
        expect(lines[0]!.edge.id).toBe('e1');
        expect(lines[0]!.back?.id).toBe('e2');
        expect(lines[0]!.ids).toEqual(['e1', 'e2']);
    });

    test('keeps the order of the edges and leaves the unpaired ones alone', () => {
        const lines = edgeLines([edge('e1', 'a', 'b'), edge('e2', 'b', 'c'), edge('e3', 'b', 'a'), edge('e4', 'c', 'd')]);
        expect(lines.map((line) => line.ids)).toEqual([['e1', 'e3'], ['e2'], ['e4']]);
        expect(lines[1]!.back).toBeNull();
    });

    test('a name on either direction names the line, and the first one wins', () => {
        expect(edgeLines([edge('e1', 'a', 'b'), edge('e2', 'b', 'a', 'context')])[0]!.label).toBe('context');
        expect(edgeLines([edge('e1', 'a', 'b', 'reads'), edge('e2', 'b', 'a', 'context')])[0]!.label).toBe('reads');
    });

    test('a line onto itself is never folded into another one', () => {
        const lines = edgeLines([edge('e1', 'a', 'a'), edge('e2', 'a', 'a')]);
        expect(lines.map((line) => line.ids)).toEqual([['e1'], ['e2']]);
    });

    test('pairs repeated directions greedily without conflating endpoint strings or duplicate ids', () => {
        const input = [
            edge('first', 'a:b', 'c'),
            edge('second', 'a:b', 'c'),
            edge('back', 'c', 'a:b'),
            edge('duplicate', 'a', 'b:c'),
            edge('duplicate', 'x', 'y'),
            edge('last', 'b:c', 'a')
        ];

        for (const padding of [[], Array.from({ length: 64 }, (_, index) => edge(`self-${index}`, 'self', 'self'))]) {
            const lines = edgeLines([...input, ...padding]);
            expect(lines.slice(0, 3).map((line) => line.ids)).toEqual([['first', 'back'], ['second'], ['duplicate', 'last']]);
            expect(lines[0]!.edge).toBe(input[0]!);
            expect(lines[0]!.back).toBe(input[2]!);
        }
    });
});

describe('what an edge aims at', () => {
    test('a text is aimed at by the box its words take up', () => {
        expect(textRect({ x: 10, y: 20, size: 16, text: 'hello' })).toEqual({ x: 10, y: 20, w: 52, h: 24 });
        expect(textRect({ x: 0, y: 0, size: 16, text: 'hello\nworld' }).h).toBe(44);
        expect(textRect({ x: 0, y: 0, size: 16, text: 'helloworld', maxWidth: 52 })).toEqual({ x: 0, y: 0, w: 52, h: 44 });
        // Never narrower than something you can aim at.
        expect(textRect({ x: 0, y: 0, size: 16, text: '' }).w).toBe(40);
    });
});

test('a line may not run onto itself or twice the same way, and the way back is a line of its own', () => {
    const edges = [edge('e1', 'a', 'b')];
    expect(canLink(edges, 'a', 'c')).toBe(true);
    expect(canLink(edges, 'a', 'a')).toBe(false);
    expect(canLink(edges, 'a', 'b')).toBe(false);
    expect(canLink(edges, 'b', 'a')).toBe(true);
    expect(canLink([...edges, edge('e2', 'b', 'a')], 'b', 'a')).toBe(false);
});
