import { afterEach, beforeEach, expect, test } from 'bun:test';
import { useChats, type ChatThreadItem } from '@adecore/agents-react/state';
import i18next from 'i18next';
import { chatSinkFor } from '@/state/chats';
import { endpointKey } from '@/state/keys';
import { chatInfoOf } from '../../testing/chat-info';
import '../../testing/dom';

const KEY = 'chat:extensionSetChat';
const english = i18next.t(KEY, { extension: '{{extension}}', settings: '{{settings}}' });

beforeEach(() => {
    // Words of its own, since whether another language is loaded depends on the test files before this one.
    i18next.addResource('en', 'chat', 'extensionSetChat', '{{settings}} by {{extension}}');
});

afterEach(() => {
    i18next.addResource('en', 'chat', 'extensionSetChat', english);
    useChats.setState({ byKey: {}, statusByKey: {}, activityByKey: {} });
});

function note(id: string, text: string): ChatThreadItem {
    return { id, kind: 'note', level: 'info', createdAt: 0, turnId: null, text };
}

test('a note of an extension that set the chat is worded by the client, however it came in, and an older one stays as it was', () => {
    const sink = chatSinkFor('fake-machine');
    const said = 'The extension "Ruimte" set this chat to Opus, effort High';
    const older = 'Ruimte set this chat to Opus, effort High';

    sink.reset('c1', chatInfoOf('c1', {}), [note('a', said), note('b', older)]);
    sink.apply('c1', { type: 'item', item: note('c', said) });
    sink.replay?.('c1', [{ type: 'item', item: note('d', said) }]);

    const chat = useChats.getState().byKey[endpointKey('fake-machine', 'c1')]!;
    const texts = chat.order.map((id) => {
        const item = chat.items[id];

        return item?.kind === 'note' ? item.text : null;
    });

    expect(texts).toEqual(['Opus, effort High by Ruimte', older, 'Opus, effort High by Ruimte', 'Opus, effort High by Ruimte']);
});
