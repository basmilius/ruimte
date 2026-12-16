import { describe, expect, test } from 'bun:test';
import { viewOffers, type ViewOffersInput } from './view-offers';

const chat: ViewOffersInput = {
    kind: 'chat',
    shared: false,
    canShare: true,
    hasCanvas: false,
    onCanvas: false,
    offersFork: false,
    asChat: null,
    asTerminal: null,
    workingFolder: '/home/ada/.ruimte/scratch/chat-1',
    filePath: null,
    written: true,
    moves: true
};

describe('what a view offers', () => {
    test('a chat in a project offers its folder and a place in the shared file, and one in the Chats project neither', () => {
        expect(viewOffers(chat)).toMatchObject({ reveal: true, share: true });
        expect(viewOffers({ ...chat, scratch: true })).toMatchObject({ reveal: false, share: false });
    });

    test('a database view is no node, so it is never offered a place on the canvas', () => {
        expect(viewOffers({ ...chat, kind: 'database', hasCanvas: true })).toMatchObject({ putOnCanvas: false, share: true });
        expect(viewOffers({ ...chat, kind: 'chat', hasCanvas: true })).toMatchObject({ putOnCanvas: true });
    });

    test.each<[string, ViewOffersInput, boolean]>([
        ['a written chat in the Chats project can become a project or move into one', { ...chat, scratch: true }, true],
        ['a chat nobody wrote in has nothing to move', { ...chat, scratch: true, written: false }, false],
        ['a chat outside the Chats project is already in one', chat, false],
        ['a machine that does not answer chat.move offers neither', { ...chat, scratch: true, moves: false }, false],
        ['only a chat moves', { ...chat, kind: 'terminal', scratch: true }, false]
    ])('%s', (_name, input, moves) => {
        expect(viewOffers(input)).toMatchObject({ makeProject: moves, moveToProject: moves });
    });
});
