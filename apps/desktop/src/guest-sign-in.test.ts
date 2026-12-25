import { describe, expect, test } from 'bun:test';
import type { BrowserSignInRequest } from '@ruimte/desktop-bridge';
import { GuestSignIns, parseSignInAnswer } from './guest-sign-in';

const STAGING = 'https://staging.example.com';

class FakeGuest {
    private readonly listeners = new Map<string, (details: { url: string; isMainFrame: boolean; isSameDocument: boolean }) => void>();

    on(event: string, listener: (details: never) => void): void {
        this.listeners.set(event, listener as never);
    }

    emit(event: string, url = '', isMainFrame = true, isSameDocument = false): void {
        this.listeners.get(event)?.({ url, isMainFrame, isSameDocument });
    }
}

function setup() {
    const guest = new FakeGuest();
    const told: (BrowserSignInRequest | null)[] = [];
    const replies: unknown[][] = [];
    const signIns = new GuestSignIns<FakeGuest>((_guest, request) => told.push(request));
    signIns.watch(guest);

    const ask = (url: string, challenge: { isMainFrame?: boolean; isProxy?: boolean } = {}): boolean =>
        signIns.ask(guest, { url, isMainFrame: true, isProxy: false, ...challenge }, (...reply) => replies.push(reply));

    return { guest, told, replies, signIns, ask };
}

describe('a page that wants a name and password', () => {
    test('asks the person and gets what they filled in', () => {
        const { guest, told, replies, signIns, ask } = setup();
        guest.emit('did-start-navigation', `${STAGING}/dashboard`);

        expect(ask(`${STAGING}/dashboard`)).toBe(true);
        expect(told).toEqual([{ id: 1, origin: STAGING, again: false }]);
        expect(replies).toEqual([]);

        signIns.answer(guest, 1, { username: 'bas', password: 'secret' });
        expect(replies).toEqual([['bas', 'secret']]);
        expect(told.at(-1)).toBeNull();
    });

    test('says so when the server refused the answer', () => {
        const { guest, told, signIns, ask } = setup();
        guest.emit('did-start-navigation', STAGING);
        ask(STAGING);
        signIns.answer(guest, 1, { username: 'bas', password: 'typo' });

        expect(ask(STAGING)).toBe(true);
        expect(told.at(-1)).toEqual({ id: 2, origin: STAGING, again: true });
    });

    test('never says a server refused the answer another server got', () => {
        const { guest, told, signIns, ask } = setup();
        guest.emit('did-start-navigation', STAGING);
        ask(STAGING);
        signIns.answer(guest, 1, { username: 'bas', password: 'secret' });
        guest.emit('did-redirect-navigation', 'https://other.example.com/');

        ask('https://other.example.com/');
        expect(told.at(-1)).toEqual({ id: 2, origin: 'https://other.example.com', again: false });
    });

    test('starts over when the person opens the page again', () => {
        const { guest, told, signIns, ask } = setup();
        guest.emit('did-start-navigation', STAGING);
        ask(STAGING);
        signIns.answer(guest, 1, { username: 'bas', password: 'typo' });
        guest.emit('did-start-navigation', STAGING);

        ask(STAGING);
        expect(told.at(-1)).toEqual({ id: 2, origin: STAGING, again: false });
    });

    test('asks for the server a redirect led to', () => {
        const { guest, told, ask } = setup();
        guest.emit('did-start-navigation', 'https://example.com/old');
        guest.emit('did-redirect-navigation', `${STAGING}/new`);

        expect(ask(`${STAGING}/new`)).toBe(true);
        expect(told).toMatchObject([{ origin: STAGING }]);
    });

    test.each(['did-start-navigation', 'did-stop-loading', 'destroyed'])('no longer asks after %s', (event) => {
        const { guest, told, replies, signIns, ask } = setup();
        guest.emit('did-start-navigation', STAGING);
        ask(STAGING);
        guest.emit(event, 'https://other.example.com');

        expect(replies).toEqual([[]]);
        expect(told.at(-1)).toBeNull();

        signIns.answer(guest, 1, { username: 'bas', password: 'secret' });
        expect(replies).toHaveLength(1);
    });

    test('keeps an answer from the server that asked after the one it was typed for', () => {
        const { guest, replies, signIns, ask } = setup();
        guest.emit('did-start-navigation', STAGING);
        ask(STAGING);
        guest.emit('did-start-navigation', 'https://other.example.com');
        ask('https://other.example.com');

        signIns.answer(guest, 1, { username: 'bas', password: 'secret' });
        expect(replies).toEqual([[]]);
    });

    test('leaves an image, a frame and a proxy to Electron', () => {
        const { guest, told, ask } = setup();
        guest.emit('did-start-navigation', 'https://example.com');
        expect(ask('https://example.com/logo.png', { isMainFrame: false })).toBe(false);
        expect(ask('https://example.com/frame', { isMainFrame: false })).toBe(false);
        expect(ask('https://example.com', { isProxy: true })).toBe(false);

        guest.emit('did-start-navigation', `${STAGING}/frame`, false);
        expect(ask(`${STAGING}/frame`)).toBe(false);

        guest.emit('did-stop-loading');
        expect(ask('https://example.com/late-frame')).toBe(false);
        expect(told).toEqual([]);
    });
});

test('an answer that is not one is dropped', () => {
    const answer = { webContentsId: 4, id: 1, credentials: { username: 'bas', password: '' } };
    expect(parseSignInAnswer(answer)).toEqual(answer);
    expect(parseSignInAnswer({ ...answer, credentials: null })).toEqual({ ...answer, credentials: null });

    for (const value of [null, 'bas', {}, { ...answer, id: '1' }, { webContentsId: 4, id: 1 }, { ...answer, credentials: { username: 'bas' } }]) {
        expect(parseSignInAnswer(value)).toBeNull();
    }
});
