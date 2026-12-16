import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { useContributions } from '@/state/extension-registry';
import { loadPoc } from '../../testing/poc';

let disposers: (() => void)[] = [];

beforeAll(async () => {
    ({ disposers } = await loadPoc('surfaces'));
});
// The stores outlive this file, and a surface left behind would draw over another file's window.
afterAll(() => disposers.forEach((dispose) => dispose()));

describe('poc-surfaces', () => {
    test('offers a node where a person adds nodes', () => {
        const add = useContributions.getState().slotEntries.find((entry) => entry.id === 'poc.surfaces/node/counter');

        expect(Object.keys(add?.slots ?? {}).toSorted()).toEqual(['canvasMenu', 'commandPalette']);
    });
});
