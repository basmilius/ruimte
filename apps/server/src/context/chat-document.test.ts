import { expect, test } from 'bun:test';
import { chatDocumentItems } from './chat-document.ts';

test('a chat for an export names the attachments of a message and not where they lie on this machine', () => {
    const items = chatDocumentItems([
        {
            id: 'ask',
            createdAt: 1,
            turnId: null,
            kind: 'user',
            text: '',
            attachments: [{ id: 'one', name: 'invoice.pdf', mime: 'application/pdf', size: 12, path: '/home/me/.ruimte/chats/one.pdf' }]
        }
    ]);

    expect(items).toEqual([
        {
            id: 'ask',
            createdAt: 1,
            turnId: null,
            kind: 'user',
            text: '',
            attachments: [{ id: 'one', name: 'invoice.pdf', mime: 'application/pdf', size: 12, path: '' }]
        }
    ]);
});
