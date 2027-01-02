import { describe, expect, test } from 'bun:test';
import type { HomeCard } from '@ruimte/contracts';
import { arrivalsOf } from './use-arrivals';

function card(id: string, column: HomeCard['column'], rest: Partial<HomeCard> = {}): HomeCard {
    return { id, column, title: id, revision: `${id}-1`, ...rest } as HomeCard;
}

const NEWS = [card('tweakers', 'first'), card('nos', 'first'), card('nu', 'second')];

function turns({ arrived }: ReturnType<typeof arrivalsOf>): [string, number, boolean][] {
    return [...arrived].map(([id, { turn, opens }]) => [id, turn, opens]);
}

describe('the cards that come in', () => {
    test('are all of the first page a person sees, row by row, in the room they have', () => {
        expect(turns(arrivalsOf(null, { rev: 1, cards: NEWS }))).toEqual([
            ['tweakers', 0, false],
            ['nu', 1, false],
            ['nos', 2, false]
        ]);
    });

    test('are the new and the moved ones, which open their room, and not the ones that stay', () => {
        const { cards } = arrivalsOf(null, { rev: 1, cards: NEWS });
        const next = [card('tweakers', 'first', { wide: true }), card('nos', 'first'), card('nu', 'second'), card('weather', 'second')];

        expect(turns(arrivalsOf(cards, { rev: 2, cards: next }))).toEqual([
            ['tweakers', 0, true],
            ['weather', 1, true]
        ]);
    });

    test('are the ones laid out again as well, each starting over, and then only fill', () => {
        const { cards } = arrivalsOf(null, { rev: 1, cards: NEWS });
        const laid = arrivalsOf(cards, { rev: 2, cards: NEWS.map((standing) => ({ ...standing, revision: 'empty', pending: true })) });

        expect(turns(laid)).toEqual([
            ['tweakers', 0, false],
            ['nu', 1, false],
            ['nos', 2, false]
        ]);
        expect(laid.cards.get('nu')?.laid).toBe(2);

        const filled = arrivalsOf(laid.cards, { rev: 3, cards: NEWS });
        expect(filled.arrived.size).toBe(0);
        expect(filled.changed.get('nu')).toBe('filled');
        expect(filled.cards.get('nu')?.laid).toBe(2);
    });
});
