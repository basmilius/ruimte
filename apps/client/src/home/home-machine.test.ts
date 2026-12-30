import { describe, expect, test } from 'bun:test';
import { LOCAL_ENDPOINT_ID } from '@/state/endpoints';
import { homeMachineOf, type HomeMachine } from './home-machine';

function machine(id: string, account = id): HomeMachine {
    return { id, name: id, entry: { id: account } as HomeMachine['entry'] };
}

const here = machine(LOCAL_ENDPOINT_ID);
const studio = machine('row-studio', 'studio');
const attic = machine('attic');

describe('the machine that keeps Home', () => {
    test('is the picked one while it is there, also when it was picked before it had a row', () => {
        expect(homeMachineOf([here, studio, attic], 'attic', true)).toBe(attic);
        expect(homeMachineOf([here, studio, attic], 'studio', true)).toBe(studio);
        expect(homeMachineOf([here, studio], 'attic', true)).toBe(here);
    });

    test("is this machine without a pick, the only one where this app runs none, and nobody's guess with several", () => {
        expect(homeMachineOf([studio, here], null, true)).toBe(here);
        expect(homeMachineOf([studio], null, false)).toBe(studio);
        expect(homeMachineOf([studio, attic], null, false)).toBeNull();
    });
});
