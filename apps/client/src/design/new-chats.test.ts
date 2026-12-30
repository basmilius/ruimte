import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { ProjectView } from '@ruimte/contracts';
import { startNewDesignChats } from '@/design/new-chats';
import { singleLayout } from '@/layout/split';
import { activeDesignChat, useDesignChat } from '@/state/design-chat';
import { useDocument } from '@/state/document';

const OTHER = { kind: 'chat', id: 'lead', name: 'Lead', node: {} } as unknown as ProjectView;

function chatOf(id: string) {
    return { id, name: id, node: {} };
}

function designWith(...later: string[]): ProjectView {
    return { kind: 'design', id: 'desktop', name: 'Desktop', path: 'desktop', node: {}, chats: later.map(chatOf) } as unknown as ProjectView;
}

function shownIn(...later: string[]): string {
    return activeDesignChat({ id: 'desktop', chats: ['desktop', ...later].map((id) => ({ id })) }, useDesignChat.getState().picked);
}

let stop: () => void;

beforeEach(() => {
    useDesignChat.setState({ picked: {} });
    useDocument.setState({ views: [OTHER, designWith('second')], layout: singleLayout('lead') });
    stop = startNewDesignChats();
});

afterEach(() => {
    stop();
    useDesignChat.setState({ picked: {}, listing: {} });
});

describe('a chat that joins a design', () => {
    test('is what a design out of sight opens on, also over a chat picked earlier', () => {
        useDesignChat.getState().pick('desktop', 'desktop');

        useDocument.setState({ views: [OTHER, designWith('second', 'third')] });

        expect(shownIn('second', 'third')).toBe('third');
    });

    test.each([
        ['picked', 'desktop'],
        ['shown as the newest', 'second']
    ])('leaves a design in sight on the chat %s', (_how, chatId) => {
        if (chatId === 'desktop') {
            useDesignChat.getState().pick('desktop', 'desktop');
        }

        useDocument.setState({ layout: singleLayout('desktop') });
        useDocument.setState({ views: [OTHER, designWith('second', 'third')] });

        expect(shownIn('second', 'third')).toBe(chatId);
    });

    test('leaves the list of chats a person has open', () => {
        useDesignChat.getState().showList('desktop', true);

        useDocument.setState({ views: [OTHER, designWith('second', 'third')] });

        expect(useDesignChat.getState().listing).toEqual({ desktop: true });
        // A comment on the page still goes to the chat the list came from.
        expect(shownIn('second', 'third')).toBe('second');
    });

    test('changes nothing for a design that opens with its project', () => {
        useDocument.setState({ views: [] });
        useDocument.setState({ views: [designWith('second', 'third')] });

        expect(useDesignChat.getState().picked).toEqual({});
    });
});
