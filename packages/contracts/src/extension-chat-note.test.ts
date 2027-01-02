import { describe, expect, test } from 'bun:test';
import { extensionSetChatNote, readExtensionSetChatNote } from './extension-chat-note.ts';

describe('the note of an extension that set a chat', () => {
    test.each(['Ruimte', 'Say "hi"', 'Notes set this chat to'])('reads back what it was written from, for an extension named %s', (extension) => {
        expect(readExtensionSetChatNote(extensionSetChatNote(extension, 'Claude Opus 5.5, effort High'))).toEqual({
            extension,
            settings: 'Claude Opus 5.5, effort High'
        });
    });

    test('is no other note, an older one of the kind included', () => {
        expect(readExtensionSetChatNote('Ruimte set this chat to Claude Opus 5.5, effort High')).toBeNull();
        expect(readExtensionSetChatNote('The folder /work is gone, so this chat continues in /home')).toBeNull();
    });
});
