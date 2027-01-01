import type { ChatCore } from '@adecore/agents/chat';

/* Loads the chat an outbox entry is for, since after a restart nobody may have opened it yet; false when it is gone. */
export async function loadStoredChat(chats: Pick<ChatCore, 'get' | 'loaded' | 'hasStored' | 'create'>, chatId: string): Promise<boolean> {
    await chats.loaded(chatId);

    if (chats.get(chatId) !== undefined) {
        return true;
    }

    if (!(await chats.hasStored(chatId))) {
        return false;
    }

    await chats.create({ chatId });

    return true;
}
