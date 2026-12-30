import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { ChatInfo, HomeChat } from '@ruimte/contracts';
import { HomeMachine, MAC, resultOf, type HomeClient } from './home-test-helpers.ts';

let machine: HomeMachine;

beforeEach(async () => {
    machine = await HomeMachine.open();
});

afterEach(async () => {
    await machine.close();
});

function waiting(info: ChatInfo | undefined): string[] {
    return info?.queue?.map((message) => message.text) ?? [];
}

/* A chat of Home whose turn ended on a question in its text while two tasks wait, on a client that reads it. */
async function heldChat(mac: HomeClient): Promise<string> {
    await mac.watch(MAC);
    const { chatId } = resultOf(await mac.ask<HomeChat>('home.start', {}));
    resultOf(await mac.ask('chat.send', { chatId, text: 'ask: Which color?' }));
    await machine.daemon.until(() => machine.daemon.chats.get(chatId)?.info.status === 'needs-you');
    const [request] = machine.daemon.chats.get(chatId)!.info.requests!;

    // The fake agent repeats the first task, so its reply ends on a question.
    for (const text of ['Shall I keep red?', 'Write the notes', 'Tag the release']) {
        resultOf(await mac.ask('chat.send', { chatId, text, delivery: 'queue' }));
    }

    resultOf(await mac.ask('chat.answer', { chatId, requestId: request!.requestId, answers: { 'Which color?': 'Blue' } }));
    await machine.daemon.until(() => machine.daemon.chats.get(chatId)?.info.queuePaused === true);

    return chatId;
}

test('a client that reads no chat hears that tasks wait for the person, and what is left of them', async () => {
    const mac = machine.client();
    const phone = machine.client();
    const chatId = await heldChat(mac);

    expect(phone.statusOf(chatId)).toMatchObject({ status: 'idle', queuePaused: true, queueAsked: { turnId: expect.any(String) } });
    expect(waiting(phone.statusOf(chatId))).toEqual(['Write the notes', 'Tag the release']);

    const [first] = phone.statusOf(chatId)!.queue!;
    resultOf(await mac.ask('chat.unqueue', { chatId, messageId: first!.id }));
    expect(waiting(phone.statusOf(chatId))).toEqual(['Tag the release']);
});
