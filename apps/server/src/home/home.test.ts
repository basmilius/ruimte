import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ChatInfo, HomeChat, HomeState } from '@ruimte/contracts';
import { catalog } from '../mcp/catalog-test-helpers.ts';
import { visibleTools } from '../mcp/mcp-route.ts';
import { itemsOf } from '../testing/test-daemon.ts';
import { card, HomeMachine, MAC, PHONE, refusalOf, resultOf, type HomeClient, type Reply } from './home-test-helpers.ts';

let machine: HomeMachine;
let mac: HomeClient;
let phone: HomeClient;

beforeEach(async () => {
    machine = await HomeMachine.open();
    mac = machine.client();
    phone = machine.client();
});

afterEach(() => machine.close());

async function start(): Promise<HomeChat> {
    return resultOf(await mac.ask<HomeChat>('home.start', {}));
}

function titles(state: HomeState | undefined): string[] {
    return state?.document.cards.map(({ title }) => title) ?? [];
}

async function homeTools(caller: string): Promise<string[]> {
    return (await visibleTools(caller, machine.daemon.host, catalog())).map(({ name }) => name).filter((name) => name.startsWith('home_'));
}

describe('the pages', () => {
    test('are one per device, and a card for both leaves the rest of each alone', async () => {
        const { chatId } = await start();
        await mac.watch(MAC);
        await phone.watch(PHONE);
        await machine.page(chatId, { devices: ['desktop'], heading: 'A calm morning', cards: [card('builds', 'All builds pass')] });
        await machine.page(chatId, { devices: ['phone-1'], cards: [card('train', 'The train leaves at nine')] });
        const [macBefore, phoneBefore] = [mac.heard.length, phone.heard.length];

        const written = await machine.tool(chatId, 'home_card', { devices: ['mac-1', 'phone-1'], card: card('review', 'Two changes wait for you') });

        expect(written.slice(1)).toEqual(['written\tmac-1\tWork Mac', 'written\tphone-1\tPocket phone']);
        expect(titles(mac.heard.at(-1))).toEqual(['All builds pass', 'Two changes wait for you']);
        expect(mac.heard.at(-1)!.document.heading).toEqual({ title: 'A calm morning', at: machine.clock.now() });
        expect(titles(phone.heard.at(-1))).toEqual(['The train leaves at nine', 'Two changes wait for you']);

        await machine.tool(chatId, 'home_card', { devices: ['phone-1'], remove: 'train' });

        expect(titles(phone.heard.at(-1))).toEqual(['Two changes wait for you']);
        // A device hears its own page only.
        expect([mac.heard.length, phone.heard.length]).toEqual([macBefore + 1, phoneBefore + 2]);
    });

    test('keep the time of a heading while a card changes, and lose the heading only when it is written empty', async () => {
        const { chatId } = await start();
        await mac.watch(MAC);
        const written = machine.clock.now();
        await machine.page(chatId, { devices: ['mac-1'], heading: 'A calm morning', cards: [card('builds', 'All builds pass')] });
        await machine.clock.advance(60_000);
        await machine.tool(chatId, 'home_card', { devices: ['mac-1'], card: card('builds', 'One build fails') });

        expect(mac.heard.at(-1)!.document).toMatchObject({ updatedAt: written + 60_000, heading: { title: 'A calm morning', at: written } });

        await machine.page(chatId, { devices: ['mac-1'], cards: [] });
        expect(mac.heard.at(-1)!.document.heading).not.toBeNull();

        await machine.page(chatId, { devices: ['mac-1'], heading: '', cards: [] });
        expect(mac.heard.at(-1)!.document.heading).toBeNull();
        // An empty page is one there is nothing to take over from.
        expect(mac.heard.at(-1)!.devices).toMatchObject([{ id: MAC.id, updatedAt: null }]);
    });

    test('go their own way after one is taken over, which a page written meanwhile refuses', async () => {
        const { chatId } = await start();
        await mac.watch(MAC);
        const { document } = await phone.watch(PHONE);
        await machine.page(chatId, { devices: ['mac-1'], cards: [card('builds', 'All builds pass')] });

        const taken = resultOf(await phone.ask<HomeState>('home.take', { deviceId: PHONE.id, from: MAC.id, baseRev: document.rev }));

        expect(titles(taken)).toEqual(['All builds pass']);
        await machine.page(chatId, { devices: ['mac-1'], cards: [card('builds', 'One build fails')] });
        expect(titles(await phone.watch(PHONE))).toEqual(['All builds pass']);
        expect(refusalOf(await phone.ask('home.take', { deviceId: PHONE.id, from: MAC.id, baseRev: document.rev }))).toBe('rev-conflict');
        expect(titles(await phone.watch(PHONE))).toEqual(['All builds pass']);
    });

    test('tell the other devices who joins, is renamed and is forgotten, which waits while that device watches', async () => {
        await mac.watch(MAC);
        await phone.watch(PHONE);
        await phone.watch({ ...PHONE, name: 'New phone' });

        expect(mac.heard.map(({ devices }) => devices.map(({ name }) => name))).toEqual([
            ['Work Mac', 'Pocket phone'],
            ['Work Mac', 'New phone']
        ]);
        expect(refusalOf(await mac.ask('home.forget', { deviceId: PHONE.id }))).toBe('device-in-use');

        phone.leave();
        resultOf(await mac.ask('home.forget', { deviceId: PHONE.id }));

        expect(mac.heard.at(-1)!.devices.map(({ id }) => id)).toEqual([MAC.id]);
    });

    test('go on for the others after one device could not be written down', async () => {
        const file = join(machine.home, 'home.json');
        await mkdir(join(file, 'in-the-way'), { recursive: true });
        expect((await mac.ask('home.watch', { device: MAC })).ok).toBe(false);
        await rm(file, { recursive: true });

        await phone.watch(PHONE);

        expect(resultOf(await phone.ask('home.forget', { deviceId: MAC.id }))).toEqual({});
        expect((await mac.watch(MAC)).devices.map(({ id }) => id)).toEqual([PHONE.id, MAC.id]);
    });

    test('stay after a restart, and a file that does not read is kept beside the empty Home', async () => {
        const { chatId } = await start();
        await mac.watch(MAC);
        await machine.page(chatId, { devices: ['mac-1'], cards: [card('builds', 'All builds pass')] });

        await machine.restart();
        expect(titles(await machine.client().watch(MAC))).toEqual(['All builds pass']);

        const file = join(machine.home, 'home.json');
        const warned = spyOn(console, 'warn').mockImplementation(() => undefined);
        await machine.restart(() => writeFile(file, 'Groceries'));
        const log = warned.mock.calls.flat().join(' ');
        warned.mockRestore();
        expect(titles(await machine.client().watch(MAC))).toEqual([]);
        // A page is a person's own words, which stay out of the log.
        expect(log).toContain('home-unreadable-');
        expect(log).not.toContain('Groceries');

        const aside = (await readdir(machine.home)).find((name) => name.startsWith('home-unreadable-'));
        expect(await readFile(join(machine.home, aside!), 'utf8')).toBe('Groceries');
    });

    test('are not written over a file that does not read while it could not be kept aside', async () => {
        const file = join(machine.home, 'home.json');
        const aside = join(machine.home, `home-unreadable-${machine.clock.now()}.json`);

        await machine.restart(async () => {
            await writeFile(file, '{ broken');
            await mkdir(aside);
        });

        expect(refusalOf(await machine.client().ask('home.watch', { device: MAC }))).toBe('home-unreadable');
        expect(await readFile(file, 'utf8')).toBe('{ broken');

        await rm(aside, { recursive: true });
        expect(titles(await machine.client().watch(MAC))).toEqual([]);
        expect(await readFile(aside, 'utf8')).toBe('{ broken');
    });
});

describe('the Home chat', () => {
    test('is one chat out of sight that a window cannot list or remove, and is made anew once it is gone', async () => {
        await phone.watch(PHONE);
        const first = await start();
        const other = resultOf(await phone.ask<HomeChat>('home.start', {}));

        expect(other).toEqual(first);
        expect(machine.daemon.bundles.projects.store.index.isHiddenChat(first.chatId)).toBe(true);

        const target = { projectId: first.projectId, viewId: first.chatId };
        expect(refusalOf(await mac.ask('project.showInlineChat', target))).toBe('inline-chat-not-found');
        expect(refusalOf(await mac.ask('project.removeInlineChat', target))).toBe('inline-chat-not-found');
        expect(refusalOf(await mac.ask('chat.move', { chatId: first.chatId, to: { projectId: machine.projects.shop }, ownFiles: 'leave' }))).toBe(
            'move-refused'
        );
        expect((await machine.tool(first.chatId, 'project_propose', { name: 'Shelf', reason: 'It grew' }))[0]).toStartWith('refused\tnot-in-chats');

        await machine.daemon.bundles.projects.store.mutate(first.projectId, (content) => ({
            content: { ...content, views: content.views.filter((view) => view.id !== first.chatId) },
            result: undefined
        }));
        await machine.daemon.pruned();
        expect(phone.heard.at(-1)!.chat).toBeNull();
        const second = await start();

        expect(second.chatId).not.toBe(first.chatId);
        expect(phone.heard.at(-1)!.chat).toEqual(second);
    });

    test('leaves nothing behind when it could not be made', async () => {
        const { projectId, chatId } = await start();
        const store = machine.daemon.bundles.projects.store;
        await store.mutate(projectId, (content) => ({ content: { ...content, views: [] }, result: undefined }));
        await machine.daemon.pruned();
        const folders = await readdir(store.scratchFolder);

        expect((await mac.ask('home.start', { provider: 'claude', account: 'nobody' })).ok).toBe(false);

        expect(await readdir(store.scratchFolder)).toEqual(folders);
        expect(store.index.viewsOf(projectId)).toEqual([]);
        expect((await start()).chatId).not.toBe(chatId);
    });

    test('reads the UI in its answers for a device, while any other chat needs its project held', async () => {
        const chat = await start();
        await mac.watch(MAC);
        await machine.daemon.chats.create({ chatId: 'lexer', provider: 'claude', cwd: machine.root });

        /* Reads the query of an answer in this chat, as a client that shows the thread does. */
        const read = async (client: HomeClient, chatId: string): Promise<Reply<unknown>> => {
            await machine.say(client, { ...chat, chatId }, 'Look:\n```ruimte-ui\n$tasks = @Query("chat.tasks", {})\n<Tag>{@Count($tasks)}</Tag>\n```');
            const answer = itemsOf(machine.daemon, chatId).findLast((item) => item.kind === 'assistant');
            const block = answer?.kind === 'assistant' ? answer.ui![0]! : null;
            resultOf(await client.ask('chat.attach', { chatId }));

            return await client.ask('ui.query', { chatId, itemId: answer!.id, blockId: block!.id, revision: block!.revision, query: '$tasks' });
        };

        expect(await read(mac, chat.chatId)).toMatchObject({ ok: true, result: { state: 'fresh', value: [] } });
        // A client that never opened Home is no device.
        expect(refusalOf(await read(phone, chat.chatId))).toBe('refused-query');
        expect(refusalOf(await read(mac, 'lexer'))).toBe('refused-query');
    });

    test('is still in chat.list after a restart, so a client knows whether it waits', async () => {
        const chat = await start();
        await machine.say(mac, chat, 'hello');
        await machine.restart();

        const { chats } = resultOf(await machine.client().ask<{ chats: ChatInfo[] }>('chat.list', {}));

        expect(chats.map(({ chatId }) => chatId)).toContain(chat.chatId);
    });

    test('hears which device a prompt came from, writes that page, and shows the person only what they typed', async () => {
        const chat = await start();
        await mac.watch(MAC);
        await phone.watch(PHONE);

        const answer = await machine.say(phone, chat, 'What is new?');

        expect(answer).toContain('"Pocket phone" (iphone, device phone-1)');
        const shown = machine.daemon.chats
            .get(chat.chatId)!
            .thread.list()
            .filter((item) => item.kind === 'user' || item.kind === 'note');
        expect(shown.map((item) => item.text)).toEqual(['What is new?']);

        await machine.tool(chat.chatId, 'home_card', { card: card('news', 'Nothing new') });
        expect(titles(phone.heard.at(-1))).toEqual(['Nothing new']);
        expect(titles(await mac.watch(MAC))).toEqual([]);

        // From a window that shows no Home, the agent has to say which device it means.
        await machine.say(machine.client(), chat, 'And now?');
        expect((await machine.tool(chat.chatId, 'home_card', { card: card('news', 'Still nothing') }))[0]).toStartWith('refused\tdevice-required');
    });

    test('works for the device whose message waited in the queue once that one goes out', async () => {
        const chat = await start();
        await mac.watch(MAC);
        await phone.watch(PHONE);
        resultOf(await mac.ask('chat.send', { chatId: chat.chatId, text: 'slow' }));
        await machine.daemon.until(() => machine.daemon.chats.get(chat.chatId)?.info.agentSessionId !== null);
        resultOf(await phone.ask('chat.send', { chatId: chat.chatId, text: 'What is new?', delivery: 'queue' }));

        await machine.tool(chat.chatId, 'home_card', { card: card('news', 'For the Mac') });
        const [waiting] = machine.daemon.chats.get(chat.chatId)!.info.queue ?? [];
        resultOf(await mac.ask('chat.sendNow', { chatId: chat.chatId, messageId: waiting!.id }));
        await machine.daemon.until(() => machine.lastAnswer(chat.chatId).includes('What is new?'));
        await machine.tool(chat.chatId, 'home_card', { card: card('news', 'For the phone') });

        expect(titles(await mac.watch(MAC))).toEqual(['For the Mac']);
        expect(titles(await phone.watch(PHONE))).toEqual(['For the phone']);
    });

    test('tells apart the same words waiting from two devices', async () => {
        const chat = await start();
        await mac.watch(MAC);
        await phone.watch(PHONE);
        resultOf(await mac.ask('chat.send', { chatId: chat.chatId, text: 'slow' }));
        await machine.daemon.until(() => machine.daemon.chats.get(chat.chatId)?.info.agentSessionId !== null);
        resultOf(await mac.ask('chat.send', { chatId: chat.chatId, text: 'go on', delivery: 'queue' }));
        resultOf(await phone.ask('chat.send', { chatId: chat.chatId, text: 'go on', delivery: 'queue' }));

        const [, fromPhone] = machine.daemon.chats.get(chat.chatId)!.info.queue ?? [];
        resultOf(await phone.ask('chat.sendNow', { chatId: chat.chatId, messageId: fromPhone!.id }));
        await machine.daemon.until(() => machine.lastAnswer(chat.chatId).includes('go on'));

        expect(machine.lastAnswer(chat.chatId)).toContain('device phone-1');
    });

    test('works for the device whose message got there first when two send the same words at once', async () => {
        const chat = await start();
        await mac.watch(MAC);
        await phone.watch(PHONE);
        // The upload is written to disk first, so the message of the phone overtakes this one.
        const attachments = [{ name: 'notes.txt', mime: 'text/plain', data: btoa('notes') }];
        const fromMac = mac.ask('chat.send', { chatId: chat.chatId, text: 'slow', attachments, delivery: 'queue' });
        resultOf(await phone.ask('chat.send', { chatId: chat.chatId, text: 'slow', delivery: 'queue' }));
        resultOf(await fromMac);

        const { info } = machine.daemon.chats.get(chat.chatId)!;
        expect(info.queue).toMatchObject([{ attachments: [{ name: 'notes.txt' }] }]);
        await machine.tool(chat.chatId, 'home_card', { card: card('news', 'For the phone') });

        expect(titles(await phone.watch(PHONE))).toEqual(['For the phone']);
        expect(titles(await mac.watch(MAC))).toEqual([]);
    });

    test('keeps the device of a waiting message when another chat has one under the same request id', async () => {
        const chat = await start();
        await mac.watch(MAC);
        await phone.watch(PHONE);
        await machine.daemon.chats.create({ chatId: 'lexer', provider: 'claude', cwd: machine.root });

        /* Leaves a message in the queue of a chat, and answers its id there. */
        const wait = async (client: HomeClient, chatId: string): Promise<string> => {
            resultOf(await client.ask('chat.send', { chatId, text: 'slow' }));
            await machine.daemon.until(() => machine.daemon.chats.get(chatId)?.info.agentSessionId !== null);
            resultOf(await client.ask('chat.send', { chatId, text: 'What is new?', delivery: 'queue', requestId: 'one' }));

            return machine.daemon.chats.get(chatId)!.info.queue![0]!.id;
        };

        const messageId = await wait(phone, chat.chatId);
        const elsewhere = await wait(mac, 'lexer');
        resultOf(await mac.ask('chat.editQueued', { chatId: 'lexer', messageId: elsewhere, text: 'Never mind' }));
        resultOf(await mac.ask('chat.unqueue', { chatId: 'lexer', messageId: elsewhere }));

        resultOf(await mac.ask('chat.sendNow', { chatId: chat.chatId, messageId }));
        await machine.daemon.until(() => machine.lastAnswer(chat.chatId).includes('What is new?'));

        expect(machine.lastAnswer(chat.chatId)).toContain('device phone-1');
    });

    test('has no device to write to in a turn that woke the agent, so it names one', async () => {
        const chat = await start();
        await mac.watch(MAC);
        await machine.say(mac, chat, 'What is new?');

        machine.daemon.chats.get(chat.chatId)!.wake({ text: 'A task is done', label: 'Task', taskIds: [] });

        expect((await machine.tool(chat.chatId, 'home_card', { card: card('news', 'News') }))[0]).toStartWith('refused\tdevice-required');
    });

    test('works for the device where a choice in its answer was pressed', async () => {
        const chat = await start();
        await mac.watch(MAC);
        await phone.watch(PHONE);
        await machine.say(mac, chat, '```ruimte-ui\n<Choices><Choice>Start now</Choice></Choices>\n```');
        const answer = itemsOf(machine.daemon, chat.chatId).findLast((item) => item.kind === 'assistant');
        const block = answer?.kind === 'assistant' ? answer.ui![0]! : null;
        const choice = block!.nodes.flatMap((node) => node.children).find((node) => node.type === 'Choice')!;

        resultOf(await phone.ask('chat.attach', { chatId: chat.chatId }));
        resultOf(
            await phone.ask('chat.uiChoice', { chatId: chat.chatId, itemId: answer!.id, blockId: block!.id, revision: block!.revision, choiceId: choice.id })
        );
        await machine.settled(chat.chatId);

        expect(machine.lastAnswer(chat.chatId)).toContain('device phone-1');
        await machine.tool(chat.chatId, 'home_card', { card: card('news', 'Started') });
        expect(titles(phone.heard.at(-1))).toEqual(['Started']);
    });
});

describe('a page that fills while its agent works', () => {
    const heads = (...ids: string[]) => ids.map((id) => ({ id, column: 'first', title: `About ${id}` }));
    const shown = () => mac.heard.at(-1)!.document.cards.map(({ id, title, pending }) => [id, title, pending === true]);

    test('shows its cards at once, and each one as it is filled, also after another one failed', async () => {
        const { chatId } = await start();
        await mac.watch(MAC);

        const laid = await machine.tool(chatId, 'home_layout', { devices: ['mac-1'], cards: heads('builds', 'news') });
        expect(laid).toContain('empty\tbuilds\tnews');
        expect(shown()).toEqual([
            ['builds', 'About builds', true],
            ['news', 'About news', true]
        ]);

        const failed = await machine.tool(chatId, 'home_fill', { devices: ['mac-1'], id: 'builds', ui: '<Teleport/>' });
        expect(failed[0]).toStartWith('refused\tbad-ui');
        const filled = await machine.tool(chatId, 'home_fill', {
            devices: ['mac-1'],
            id: 'news',
            title: 'It snows',
            ui: 'All day.',
            heading: 'A white morning'
        });
        expect(filled).toContain('empty\tbuilds');
        expect(shown()).toEqual([
            ['builds', 'About builds', true],
            ['news', 'It snows', false]
        ]);
        expect(mac.heard.at(-1)!.document.heading?.title).toBe('A white morning');
    });

    test('keeps no empty card once the turn ends, and gives back what stood there before it', async () => {
        const chat = await start();
        await mac.watch(MAC);
        await machine.page(chat.chatId, { devices: ['mac-1'], heading: 'A calm morning', cards: [card('builds', 'All builds pass')] });

        await machine.tool(chat.chatId, 'home_layout', { devices: ['mac-1'], heading: '', cards: heads('train', 'news') });
        await machine.say(mac, chat, 'Never mind');
        expect(shown()).toEqual([['builds', 'All builds pass', false]]);
        expect(mac.heard.at(-1)!.document.heading?.title).toBe('A calm morning');

        await machine.tool(chat.chatId, 'home_layout', { devices: ['mac-1'], cards: heads('builds', 'train', 'news') });
        await machine.tool(chat.chatId, 'home_fill', { devices: ['mac-1'], id: 'news', ui: 'It snows.' });
        await machine.say(mac, chat, 'That will do');
        expect(shown()).toEqual([
            ['builds', 'All builds pass', false],
            ['news', 'About news', false]
        ]);
    });

    test('has no empty card after a restart, nor on a device that takes it over', async () => {
        const { chatId } = await start();
        const { document } = await phone.watch(PHONE);
        await mac.watch(MAC);
        await machine.tool(chatId, 'home_layout', { devices: ['mac-1'], cards: heads('builds', 'news') });
        await machine.tool(chatId, 'home_fill', { devices: ['mac-1'], id: 'news', ui: 'It snows.' });

        const taken = resultOf(await phone.ask<HomeState>('home.take', { deviceId: PHONE.id, from: MAC.id, baseRev: document.rev }));
        expect(titles(taken)).toEqual(['About news']);

        await machine.restart();
        expect(titles(await machine.client().watch(MAC))).toEqual(['About news']);
    });
});

describe('the tools', () => {
    test('are listed for the Home chat and a routine run in Chats, and for no other chat', async () => {
        const chat = await start();
        await mac.watch(MAC);

        expect(await homeTools(chat.chatId)).toEqual(['home_read', 'home_layout', 'home_fill', 'home_card']);
        expect(await homeTools('lexer')).toEqual([]);

        const run = async (projectId: string): Promise<string> => {
            const { revs } = resultOf(await mac.ask<{ revs: Record<string, number> }>('routine.list', { projectId }));
            const routine = {
                id: 'morning',
                outputKey: 'morning',
                kind: 'agent',
                title: 'Morning page',
                prompt: 'Write my page.',
                provider: 'claude',
                mode: 'supervised',
                perRun: 'new',
                schedule: { kind: 'weekly', days: [1, 2, 3, 4, 5], time: '08:00' }
            };
            resultOf(await mac.ask('routine.save', { projectId, baseRev: revs[projectId] ?? 0, routine, shared: false }));
            resultOf(await mac.ask('routine.runNow', { projectId, routineId: 'morning' }));
            const { hiddenAgents } = machine.daemon.bundles.projects.store;
            await machine.daemon.until(() => hiddenAgents.all().some((agent) => agent.projectId === projectId));
            const chatId = hiddenAgents.all().find((agent) => agent.projectId === projectId)!.node.id;
            await machine.daemon.until(() => machine.lastAnswer(chatId) !== '');

            return chatId;
        };

        const inChats = await run(chat.projectId);
        const inProject = await run(machine.projects.parser);

        expect(await homeTools(inChats)).toEqual(['home_read', 'home_layout', 'home_fill', 'home_card']);
        expect(await homeTools(inProject)).toEqual([]);
        expect((await machine.tool(inChats, 'home_layout', { cards: [] }))[0]).toStartWith('refused\tdevice-required');

        await machine.page(inChats, { devices: ['desktop'], heading: 'Good morning', cards: [card('builds', 'All builds pass')] });

        expect((await mac.watch(MAC)).document.heading).toEqual({ title: 'Good morning', from: 'Morning page', routine: true, at: machine.clock.now() });
    });

    test('are there on request for any other agent of this machine, which names the devices', async () => {
        await mac.watch(MAC);
        await phone.watch(PHONE);

        const run = (name: string, input: unknown) => machine.tool('lexer', 'tool_run', { id: name, input: JSON.stringify(input) });
        const offered = (await machine.tool('lexer', 'tool_list')).map((line) => line.split('\t')[1]);

        expect(offered).toEqual(expect.arrayContaining(['home_read', 'home_layout', 'home_fill', 'home_card']));
        expect((await machine.tool('lexer', 'guide', { topic: 'home' })).join('\n')).toContain('`tool_run`');
        expect((await run('home_card', { card: card('lexer', 'The lexer is done') }))[0]).toStartWith('refused\tdevice-required');
        expect((await run('home_card', { devices: ['desktop', 'iphone'], card: { id: 'lexer' } }))[0]).toStartWith('refused\tbad-');

        await run('home_card', { devices: ['desktop', 'iphone'], card: card('lexer', 'The lexer is done') });

        expect(titles(mac.heard.at(-1))).toEqual(['The lexer is done']);
        expect(titles(phone.heard.at(-1))).toEqual(['The lexer is done']);
        expect(JSON.stringify(mac.heard.at(-1))).not.toContain('writtenFrom');
    });

    test('hide what other projects wrote from an agent that may not reach them, and still let it keep those cards', async () => {
        const { chatId } = await start();
        await mac.watch(MAC);
        await machine.page(chatId, { devices: ['mac-1'], heading: 'The cart is broken', cards: [card('cart', 'Fix the cart today')] });

        const read = async () => (await machine.tool('lexer', 'tool_run', { id: 'home_read', input: '{"device":"mac-1"}' })).join('\n');
        const run = (name: string, input: unknown) =>
            machine.tool('lexer', 'tool_run', { id: name, input: JSON.stringify({ devices: ['mac-1'], ...(input as object) }) });

        await run('home_layout', { cards: [{ id: 'cart' }, { id: 'lexer', column: 'first', title: 'The lexer' }] });
        await run('home_fill', { id: 'lexer', title: 'The lexer is done', ui: 'It passes.' });
        // Filling keeps the head of a card, which would tell what it is about.
        expect((await run('home_fill', { id: 'cart', ui: 'Mine now.' }))[0]).toStartWith('refused\tcard-hidden');

        expect(titles(mac.heard.at(-1))).toEqual(['Fix the cart today', 'The lexer is done']);
        expect(mac.heard.at(-1)?.document.heading?.title).toBe('The cart is broken');

        const hidden = await read();

        expect(hidden).toContain('The lexer is done');
        expect(hidden).toContain(machine.projects.parser);
        expect(hidden).not.toContain('The cart is broken');
        expect(hidden).not.toContain('Fix the cart today');

        await machine.daemon.bundles.machine.identity.setSwitches({ reachOpenProjects: true });

        expect(await read()).toContain('Fix the cart today');
    });

    test('are not there for an agent another machine started', async () => {
        await mac.watch(MAC);
        const fromPeer = spyOn(machine.daemon.bundles.agents.untrusted, 'fromPeer').mockReturnValue(true);

        try {
            expect((await machine.tool('lexer', 'tool_list')).join('\n')).not.toContain('home_');
            expect((await machine.tool('lexer', 'home_read'))[0]).toStartWith('refused\tnot-home');
        } finally {
            fromPeer.mockRestore();
        }
    });

    test('come with a routine the Home chat proposes in Chats, which waits for the person', async () => {
        const { chatId, projectId } = await start();

        const saved = await machine.tool(chatId, 'routine_new', { title: 'Morning page', at: 'weekdays 08:00', prompt: 'Write my page.' });

        expect(saved[0]).not.toStartWith('refused');
        const { routines } = resultOf(await mac.ask<{ routines: Array<{ approved: boolean }> }>('routine.list', { projectId }));
        expect(routines.map(({ approved }) => approved)).toEqual([false]);
    });

    test('write nothing when the markup of one card fails, one device is unknown or the page was written since', async () => {
        const { chatId } = await start();
        await mac.watch(MAC);
        await phone.watch(PHONE);
        const read = JSON.parse((await machine.tool(chatId, 'home_read')).join('\n')) as { revision: number };

        const broken = await machine.tool(chatId, 'home_card', {
            devices: ['mac-1'],
            card: card('broken', 'Broken', { ui: '<Summary>Fine</Summary>\n<Teleport/>' })
        });
        expect(broken[0]).toStartWith('refused\tbad-ui');
        expect(broken[1]).toStartWith('error\tbroken\tline 2: ');

        const unknown = await machine.tool(chatId, 'home_card', { devices: ['mac-1', 'watch-1'], card: card('fine', 'Fine') });
        expect(unknown).toEqual([
            expect.stringContaining('refused\tunknown-device'),
            'device\tmac-1\tdesktop\tWork Mac',
            'device\tphone-1\tiphone\tPocket phone'
        ]);

        await machine.tool(chatId, 'home_card', { devices: ['phone-1'], card: card('fine', 'Fine') });
        const late = await machine.tool(chatId, 'home_card', { devices: ['mac-1', 'phone-1'], card: card('late', 'Late'), revision: read.revision });
        expect(late[0]).toStartWith('refused\trev-conflict');

        expect(titles(await mac.watch(MAC))).toEqual([]);
        expect(titles(await phone.watch(PHONE))).toEqual(['Fine']);
    });

    test('take a kind for the one device of it, and every device by id once there are more', async () => {
        const { chatId } = await start();
        await mac.watch(MAC);
        await phone.watch({ id: 'mac-2', name: 'Home Mac', kind: 'desktop' });

        const refused = await machine.tool(chatId, 'home_card', { devices: ['desktop'], card: card('news', 'News') });
        expect(refused).toEqual([expect.stringContaining('refused\tseveral-devices'), 'device\tmac-1\tdesktop\tWork Mac', 'device\tmac-2\tdesktop\tHome Mac']);

        const written = await machine.tool(chatId, 'home_card', { devices: ['mac-1', 'mac-2'], card: card('news', 'News') });
        expect(written.filter((line) => line.startsWith('written'))).toHaveLength(2);
    });
});
