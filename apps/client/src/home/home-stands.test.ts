import { describe, expect, test } from 'bun:test';
import { homeStands, type HomeStart } from './home-stands';

const connecting = { status: 'connecting', attempts: 0 } as const;

function start(change: Partial<HomeStart>): HomeStart {
    return { projects: 0, before: null, accountFailed: false, links: [connecting], ...change };
}

describe('whether Home has something to show', () => {
    test('not while the account, its machines or every first link is still on its way', () => {
        expect(homeStands(start({ before: 'loading', links: [] }))).toBe(false);
        expect(homeStands(start({ before: 'signing-in', links: [] }))).toBe(false);
        expect(homeStands(start({}))).toBe(false);
        expect(homeStands(start({ links: [undefined, connecting] }))).toBe(false);
    });

    test('the projects of an earlier session, whatever is still on its way', () => {
        expect(homeStands(start({ projects: 1, before: 'loading', links: [] }))).toBe(true);
    });

    test('a person who has to sign in', () => {
        expect(homeStands(start({ before: 'sign-in', links: [] }))).toBe(true);
    });

    test('an account or a list of machines that could not be read', () => {
        expect(homeStands(start({ before: 'loading', accountFailed: true, links: [] }))).toBe(true);
    });

    test('an account without machines', () => {
        expect(homeStands(start({ links: [] }))).toBe(true);
    });

    test('a machine that answered', () => {
        expect(homeStands(start({ links: [connecting, { status: 'open', attempts: 0 }] }))).toBe(true);
    });

    test('a machine that cannot be reached', () => {
        expect(homeStands(start({ links: [{ status: 'connecting', attempts: 1 }] }))).toBe(true);
        expect(homeStands(start({ links: [{ status: 'closed', attempts: 0, failure: 'no answer' }] }))).toBe(true);
    });
});
