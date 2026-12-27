import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { chatAttachmentsFolder, chatVisualsFolder } from './home';

describe('the layout of $RUIMTE_HOME', () => {
    test('keeps a chat in a folder of its own, however odd its id', () => {
        expect(chatVisualsFolder('/home/r', 'chat-1')).toBe(join('/home/r', 'chats', 'chat-1.visuals'));
        expect(chatVisualsFolder('/home/r', 'chat/1')).toBe(join('/home/r', 'chats', 'chat%2F1.visuals'));
        expect(chatAttachmentsFolder('/home/r', 'chat-1')).toBe(join('/home/r', 'attachments', 'chat-1'));
        expect(chatAttachmentsFolder('/home/r', '..')).toBe(join('/home/r', 'attachments', '%2E%2E'));
    });
});
