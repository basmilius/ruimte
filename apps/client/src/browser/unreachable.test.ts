import { expect, test } from 'bun:test';
import { unreachableAddress } from '@/browser/unreachable';

const PAGE = { url: 'http://localhost:5199/orders', title: '', error: null, streamError: null };

function failed(code: number, more: object = {}) {
    return { ...PAGE, error: { url: PAGE.url, code, description: '', ...more } };
}

test('a page waits for a server only when nobody answered, not when it failed another way', () => {
    expect(unreachableAddress('local', failed(-102))).toBe(PAGE.url);
    expect(unreachableAddress('local', failed(-105))).toBeNull();
    expect(unreachableAddress('local', failed(-102, { ownerRoute: true }))).toBeNull();
    expect(unreachableAddress('local', failed(-102, { crashed: true }))).toBeNull();
    expect(unreachableAddress('local', PAGE)).toBeNull();
});

test('a page the machine runs waits by the name of its failure', () => {
    expect(unreachableAddress('studio', { ...PAGE, streamError: 'net::ERR_CONNECTION_REFUSED' })).toBe(PAGE.url);
    expect(unreachableAddress('studio', { ...PAGE, streamError: 'net::ERR_NAME_NOT_RESOLVED' })).toBeNull();
});

test('a local server of another machine waits by the page its proxy answers with', () => {
    const answered = { ...PAGE, title: 'localhost:5199 did not open' };

    expect(unreachableAddress('studio', answered)).toBe(PAGE.url);
    expect(unreachableAddress('local', answered)).toBeNull();
    expect(unreachableAddress('studio', { ...answered, title: 'localhost:3000 did not open' })).toBeNull();
});
