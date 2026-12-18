import { describe, expect, test } from 'bun:test';
import { adjacentTurn, turnsOf } from './turn-step';

const STRUCTURE = {
    'user-1': { id: 'user-1', kind: 'user', createdAt: 1, turnId: 'turn-1', text: 'a' },
    'tool-1': { id: 'tool-1', kind: 'tool', createdAt: 2, turnId: 'turn-1' },
    'user-2': { id: 'user-2', kind: 'user', createdAt: 3, turnId: 'turn-2', text: 'b' },
    'agent-3': { id: 'agent-3', kind: 'turn', createdAt: 4, turnId: 'turn-3' },
    note: { id: 'note', kind: 'notice', createdAt: 5 }
} as unknown as Parameters<typeof turnsOf>[1];

describe('turnsOf', () => {
    test('lists each turn once in thread order and skips rows that belong to none', () => {
        expect(turnsOf(['user-1', 'tool-1', 'note', 'user-2', 'agent-3', 'gone'], STRUCTURE)).toEqual(['turn-1', 'turn-2', 'turn-3']);
    });
});

describe('adjacentTurn', () => {
    const turns = ['turn-1', 'turn-2', 'turn-3'];

    test('steps from the turn at the top of the thread', () => {
        expect(adjacentTurn(turns, 'turn-2', -1)).toBe('turn-1');
        expect(adjacentTurn(turns, 'turn-2', 1)).toBe('turn-3');
    });

    test('has no turn past either end', () => {
        expect(adjacentTurn(turns, 'turn-1', -1)).toBeNull();
        expect(adjacentTurn(turns, 'turn-3', 1)).toBeNull();
    });

    test('without a turn in view, backwards lands on the last turn and forwards stays put', () => {
        expect(adjacentTurn(turns, null, -1)).toBe('turn-3');
        expect(adjacentTurn(turns, null, 1)).toBeNull();
        expect(adjacentTurn([], null, -1)).toBeNull();
    });

    test('knows no turn beside one the thread does not hold', () => {
        expect(adjacentTurn(turns, 'turn-9', 1)).toBeNull();
    });
});
