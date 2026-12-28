import { describe, expect, test } from 'bun:test';
import type { HomeCard } from '@ruimte/contracts';
import { columnsFor, firstInView, firstToShow, placeCards } from './columns';

function card(id: string, column: HomeCard['column'], wide = false): HomeCard {
    return { id, column, title: id, revision: '1', block: {} as HomeCard['block'], ...(wide ? { wide } : {}) };
}

const ids = (cards: readonly HomeCard[]): string[] => cards.map(({ id }) => id);

describe('the columns of Home', () => {
    test.each([
        [0, 1],
        [639, 1],
        [640, 2],
        [1079, 2],
        [1080, 3]
    ])('%p of room fits %p', (width, count) => {
        expect(columnsFor(width)).toBe(count as 1 | 2 | 3);
    });

    test('the column at the left stays while it can, and the last page stays full', () => {
        expect(firstInView(1, 1)).toBe(1);
        expect(firstInView(1, 2)).toBe(1);
        expect(firstInView(2, 2)).toBe(1);
        expect(firstInView(2, 3)).toBe(0);
    });

    test('a column comes in view with no more steps than it takes', () => {
        expect(firstToShow(1, 0, 2)).toBe(0);
        expect(firstToShow(2, 0, 2)).toBe(1);
        expect(firstToShow(0, 1, 2)).toBe(0);
        expect(firstToShow(2, 0, 1)).toBe(2);
    });

    test('a wide card stands over both columns with three in view and leads the first with fewer', () => {
        const cards = [card('merged', 'first'), card('ci', 'second'), card('network', 'second', true)];

        const three = placeCards(cards, 3);
        expect([ids(three.wide), ids(three.first), ids(three.second)]).toEqual([['network'], ['merged'], ['ci']]);

        for (const count of [1, 2] as const) {
            const fewer = placeCards(cards, count);
            expect([ids(fewer.wide), ids(fewer.first), ids(fewer.second)]).toEqual([[], ['network', 'merged'], ['ci']]);
        }
    });
});
