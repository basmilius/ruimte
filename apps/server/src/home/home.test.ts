import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { HOME_MAX_CARDS, type ChatInfo, type HomeChat, type HomeState, type ProjectNode } from '@ruimte/contracts';
import { catalog } from '../mcp/catalog-test-helpers.ts';
import { visibleTools } from '../mcp/mcp-route.ts';
import { canvasContent, chatNode } from '../testing/canvas-content.ts';
import { itemsOf, turnsOf } from '../testing/test-daemon.ts';
import { HomeChats } from './home-chat.ts';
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

/* The chat the Mac asks from, as a client that goes on with it starts it. */
async function start(): Promise<HomeChat> {
    await mac.watch(MAC);

    return resultOf(await mac.ask<HomeChat>('home.start', {}));
}

/* The empty chat for the next question of the Mac. */
async function prepare(): Promise<HomeChat> {
    await mac.watch(MAC);

    return resultOf(await mac.ask<HomeChat>('home.prepare', {}));
}

/* Asks something from the prompt box of the Mac, and answers the chat that took it. */
async function ask(text: string): Promise<HomeChat> {
    const chat = await prepare();
    await machine.say(mac, chat, text);

    return chat;
}

/* The chats of Home the machine still has, by the views in Chats. */
function chatIds(): string[] {
    const { index, scratchFolder } = machine.daemon.bundles.projects.store;
    const projectId = [...index.projectIds()].find((id) => index.folderOf(id) === scratchFolder);

    return (projectId === undefined ? [] : (index.viewsOf(projectId) ?? [])).map(({ id }) => id);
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

describe('a chat of Home', () => {
    test('is out of sight, and a window cannot list, move or remove it', async () => {
        const chat = await start();
        await phone.watch(PHONE);

        expect(machine.daemon.bundles.projects.store.index.isHiddenChat(chat.chatId)).toBe(true);
        const target = { projectId: chat.projectId, viewId: chat.chatId };
        expect(refusalOf(await mac.ask('project.showInlineChat', target))).toBe('inline-chat-not-found');
        expect(refusalOf(await mac.ask('project.removeInlineChat', target))).toBe('inline-chat-not-found');
        expect(refusalOf(await mac.ask('chat.move', { chatId: chat.chatId, to: { projectId: machine.projects.shop }, ownFiles: 'leave' }))).toBe(
            'move-refused'
        );
        expect((await machine.tool(chat.chatId, 'project_propose', { name: 'Shelf', reason: 'It grew' }))[0]).toStartWith('refused\tnot-in-chats');
    });

    test('is one per device, and none for a connection that is no device', async () => {
        const chat = await start();
        await phone.watch(PHONE);
        const other = resultOf(await phone.ask<HomeChat>('home.start', {}));

        expect(await start()).toEqual(chat);
        expect(other.chatId).not.toBe(chat.chatId);
        expect((await mac.watch(MAC)).chat).toEqual(chat);
        expect((await phone.watch(PHONE)).chat).toEqual(other);
        expect(refusalOf(await machine.client().ask('home.prepare', {}))).toBe('device-not-found');
    });

    test('is a new one for every question, and the one before it is gone', async () => {
        const first = await ask('What is new?');
        expect(mac.heard.at(-1)).toMatchObject({ chat: first, next: null });
        const second = await prepare();
        expect(mac.heard.at(-1)).toMatchObject({ chat: first, next: second });
        expect(await prepare()).toEqual(second);
        // Preparing takes nothing away: the last answer is there until the next question.
        expect(machine.daemon.chats.get(first.chatId)).toBeDefined();

        await machine.say(mac, second, 'And now?');
        await machine.daemon.bundles.home.chats.settled();

        expect(chatIds()).toEqual([second.chatId]);
        expect(await machine.daemon.chats.readChat(first.chatId)).toBeNull();
        expect(await readdir(machine.daemon.bundles.projects.store.scratchFolder)).not.toContain(first.chatId);
        expect((await mac.watch(MAC)).chat).toEqual(second);
    });

    test('keeps a folder in which its agent made something', async () => {
        const { scratchFolder } = machine.daemon.bundles.projects.store;
        const first = await ask('Write a report');
        await writeFile(join(scratchFolder, first.chatId, 'report.md'), 'All is well.');

        await ask('Thanks');
        await machine.daemon.bundles.home.chats.settled();

        expect(await readFile(join(scratchFolder, first.chatId, 'report.md'), 'utf8')).toBe('All is well.');
    });

    test('goes on with its work after the next question, and is gone once that is done', async () => {
        const first = await prepare();
        resultOf(await mac.ask('chat.send', { chatId: first.chatId, text: 'slow' }));
        await machine.daemon.until(() => machine.daemon.chats.get(first.chatId)?.info.agentSessionId !== null);
        const second = await ask('Something else');

        expect(chatIds()).toEqual([first.chatId, second.chatId]);
        await machine.tool(first.chatId, 'home_card', { card: card('news', 'Still at it') });
        expect(titles(mac.heard.at(-1))).toEqual(['Still at it']);

        resultOf(await mac.ask('chat.cancel', { chatId: first.chatId }));
        await machine.settled(first.chatId);
        await machine.daemon.bundles.home.chats.settled();
        expect(chatIds()).toEqual([second.chatId]);
    });

    test('is gone after a restart when the machine stopped before it could go', async () => {
        const first = await ask('What is new?');
        const sweep = HomeChats.prototype.sweepSoon;
        const asked = Promise.withResolvers<void>();
        const sweeping = spyOn(HomeChats.prototype, 'sweepSoon').mockReturnValue(undefined);
        const second = await ask('Something else');
        expect(chatIds()).toContain(first.chatId);
        sweeping.mockImplementation(function (this: HomeChats) {
            sweep.call(this);
            asked.resolve();
        });
        await machine.restart();
        await asked.promise;
        await machine.daemon.bundles.home.chats.settled();
        sweeping.mockRestore();

        expect(chatIds()).toEqual([second.chatId]);
    });

    test('starts the way the last one did, or on another CLI once the person picks one', async () => {
        const first = await prepare();
        resultOf(await mac.ask('chat.configure', { chatId: first.chatId, runtimeMode: 'supervised' }));
        await machine.say(mac, first, 'What is new?');
        const second = await prepare();
        expect(machine.daemon.chats.get(second.chatId)!.info).toMatchObject({ provider: 'claude', runtimeMode: 'supervised' });

        const other = resultOf(await mac.ask<HomeChat>('home.prepare', { provider: 'codex' }));
        await machine.daemon.bundles.home.chats.settled();

        // Another CLI starts in Full access by itself, which the person did not pick.
        expect(machine.daemon.chats.get(other.chatId)!.info).toMatchObject({ provider: 'codex', runtimeMode: 'supervised' });
        expect(await prepare()).toEqual(other);
        expect((await mac.watch(MAC)).chat).toEqual(first);
    });

    test('keeps its mode on another CLI while there is no empty chat yet', async () => {
        const first = await prepare();
        resultOf(await mac.ask('chat.configure', { chatId: first.chatId, runtimeMode: 'auto-accept-edits' }));
        await machine.say(mac, first, 'What is new?');

        const other = resultOf(await mac.ask<HomeChat>('home.prepare', { provider: 'codex' }));

        expect(machine.daemon.chats.get(other.chatId)!.info).toMatchObject({ provider: 'codex', runtimeMode: 'auto-accept-edits' });
    });

    test('is named to its device while it asks something after the next question, and goes once it is answered', async () => {
        await phone.watch(PHONE);
        const first = await prepare();
        resultOf(await mac.ask('chat.configure', { chatId: first.chatId, runtimeMode: 'supervised' }));
        resultOf(await mac.ask('chat.send', { chatId: first.chatId, text: 'tool: ls' }));
        const info = () => machine.daemon.chats.get(first.chatId)?.info;
        await machine.daemon.until(() => info()?.status === 'needs-you');
        const second = await ask('Something else');

        expect(await mac.watch(MAC)).toMatchObject({ chat: second, leaving: [first] });
        expect((await phone.watch(PHONE)).leaving).toEqual([]);

        const requestId = info()!.requests![0]!.requestId;
        resultOf(await mac.ask('chat.approve', { chatId: first.chatId, requestId, decision: 'allow' }));
        await machine.settled(first.chatId);
        await machine.daemon.bundles.home.chats.settled();

        expect(mac.heard.at(-1)).toMatchObject({ chat: second, leaving: [] });
        expect(chatIds()).toEqual([second.chatId]);
    });

    test('stays until it heard how the person answered its card', async () => {
        const first = await ask('What is new?');
        const sweep = HomeChats.prototype.sweepSoon;
        const sweeping = spyOn(HomeChats.prototype, 'sweepSoon').mockReturnValue(undefined);
        await ask('Something else');
        const told = machine.daemon.bundles.agents.outboxLink.oweAnswer(first.chatId, { text: 'It was confirmed', label: 'Confirmed' });
        sweep.call(machine.daemon.bundles.home.chats);
        await machine.daemon.bundles.home.chats.settled();
        sweeping.mockRestore();

        expect(chatIds()).toContain(first.chatId);
        await told;
    });

    test('takes another question in the same conversation, also after a restart', async () => {
        const chat = await ask('What is new?');
        await machine.restart();
        mac = machine.client();

        expect(await start()).toEqual(chat);
        await machine.say(mac, chat, 'Tell me more');

        expect((await mac.watch(MAC)).chat).toEqual(chat);
    });

    test('goes on under another account as the chat of its device, out of sight and in the same folder', async () => {
        await machine.withSecondAccount();
        mac = machine.client();
        const { scratchFolder } = machine.daemon.bundles.projects.store;
        const first = await ask('limit:1600');
        const next = await prepare();

        const { chatId } = resultOf(await mac.ask<{ chatId: string }>('chat.continueOn', { chatId: first.chatId, account: 'personal' }));
        expect(chatId).not.toBe(first.chatId);
        expect(await mac.watch(MAC)).toMatchObject({ chat: { ...first, chatId }, next });
        expect(machine.daemon.bundles.projects.store.index.isHiddenChat(chatId)).toBe(true);
        expect(await homeTools(chatId)).toContain('home_card');

        await machine.settled(chatId);
        await machine.daemon.bundles.home.chats.settled();
        expect(chatIds()).toEqual(expect.arrayContaining([chatId, next.chatId]));
        expect(chatIds()).not.toContain(first.chatId);
        expect(await readdir(scratchFolder)).toContain(first.chatId);

        await machine.restart();
        mac = machine.client();
        expect(await start()).toEqual({ ...first, chatId });
        expect(machine.daemon.chats.get(chatId)!.info).toMatchObject({ account: 'personal', cwd: join(scratchFolder, first.chatId) });

        await ask('Something else');
        await machine.daemon.bundles.home.chats.settled();
        expect(chatIds()).not.toContain(chatId);
        expect(await readdir(scratchFolder)).not.toContain(first.chatId);
    });

    test('goes on under another account out of sight when another question takes its place meanwhile, and goes once it is done', async () => {
        await machine.withSecondAccount();
        mac = machine.client();
        const { core } = machine.daemon.bundles.agents.chatManager;
        const { chats } = machine.daemon.bundles.home;
        const { scratchFolder } = machine.daemon.bundles.projects.store;
        const first = await ask('limit:1600');
        const forking = Promise.withResolvers<void>();
        const replaced = Promise.withResolvers<void>();
        const readChat = core.readChat.bind(core);
        const read = spyOn(core, 'readChat').mockImplementationOnce(async (chatId) => {
            forking.resolve();
            await replaced.promise;

            return await readChat(chatId);
        });

        try {
            const continuing = mac.ask<{ chatId: string }>('chat.continueOn', { chatId: first.chatId, account: 'personal' });
            await forking.promise;
            const other = await ask('Something else');
            await chats.settled();
            expect(chatIds()).toContain(first.chatId);
            replaced.resolve();

            const { chatId } = resultOf(await continuing);
            expect(mac.statusOf(chatId)).toMatchObject({ account: 'personal', cwd: join(scratchFolder, first.chatId) });
            await machine.daemon.until(() => (machine.daemon.chats.get(chatId)?.info.activeTurnId ?? null) === null);
            await chats.settled();
            expect(chatIds()).toEqual([other.chatId]);
            expect((await mac.watch(MAC)).chat).toEqual(other);
            expect(await readdir(scratchFolder)).not.toContain(first.chatId);
        } finally {
            read.mockRestore();
        }
    });

    /* A chat of Home that stopped on a limit while two messages waited behind that turn. */
    async function limitedWithQueue(): Promise<HomeChat> {
        await mac.watch(MAC);
        const chat = resultOf(await mac.ask<HomeChat>('home.prepare', {}));
        const { chatId } = chat;
        resultOf(await mac.ask('chat.send', { chatId, text: 'ask: Which color?' }));
        await machine.daemon.until(() => machine.daemon.chats.get(chatId)?.info.status === 'needs-you');
        const [request] = machine.daemon.chats.get(chatId)!.info.requests!;

        for (const text of ['limit:1600', 'ask: Which size?', 'Tag the release']) {
            resultOf(await mac.ask('chat.send', { chatId, text, delivery: 'queue' }));
        }

        resultOf(await mac.ask('chat.answer', { chatId, requestId: request!.requestId, answers: { 'Which color?': 'Blue' } }));
        await machine.daemon.until(() => turnsOf(machine.daemon, chatId).at(-1)?.limit !== undefined);
        await machine.settled(chatId);
        expect(machine.daemon.chats.get(chatId)!.info.queue).toHaveLength(2);

        return chat;
    }

    test.each<[string, () => Promise<HomeChat>, (chatId: string) => Promise<void>]>([
        ['got a message', () => ask('limit:1600'), async (chatId) => void (await machine.say(mac, { projectId: 'chats', chatId }, 'And my reviews?'))],
        [
            'sent the first of its queue',
            limitedWithQueue,
            async (chatId) => {
                const [waiting] = machine.daemon.chats.get(chatId)!.info.queue!;
                resultOf(await mac.ask('chat.sendNow', { chatId, messageId: waiting!.id }));
                await machine.daemon.until(() => machine.daemon.chats.get(chatId)?.info.status === 'needs-you');
            }
        ],
        [
            'was woken',
            () => ask('limit:1600'),
            async (chatId) => {
                machine.daemon.chats.get(chatId)!.wake({ text: 'A task is done.', label: 'Task', taskIds: [] });
                await machine.settled(chatId);
            }
        ]
    ])('stays where it is when it %s while the fork under another account was made', async (_, stopOnLimit, goOn) => {
        await machine.withSecondAccount();
        mac = machine.client();
        const { core } = machine.daemon.bundles.agents.chatManager;
        const first = await stopOnLimit();
        await machine.daemon.bundles.home.chats.settled();
        const before = chatIds();
        const forking = Promise.withResolvers<void>();
        const told = Promise.withResolvers<void>();
        const copySidecars = core.copySidecars.bind(core);
        const copy = spyOn(core, 'copySidecars').mockImplementationOnce(async (...copied) => {
            forking.resolve();
            await told.promise;
            await copySidecars(...copied);
        });

        try {
            const continuing = mac.ask('chat.continueOn', { chatId: first.chatId, account: 'personal' });
            await forking.promise;
            await goOn(first.chatId);
            told.resolve();

            expect(refusalOf(await continuing)).toBe('chat-busy');
            await machine.daemon.bundles.home.chats.settled();
            expect((await mac.watch(MAC)).chat).toEqual(first);
            expect(chatIds()).toEqual(before);
        } finally {
            copy.mockRestore();
        }
    });

    test('leaves no fork behind when Home could not keep the one that went on under another account', async () => {
        await machine.withSecondAccount();
        mac = machine.client();
        const { chats, store } = machine.daemon.bundles.home;
        const first = await ask('limit:1600');
        await chats.settled();
        const before = chatIds();
        const write = spyOn(store, 'setChats').mockImplementationOnce(() => {
            throw new Error('The disk is full');
        });

        try {
            const refused = await mac.ask('chat.continueOn', { chatId: first.chatId, account: 'personal' });
            expect(refused.ok).toBe(false);
            expect(chatIds()).toEqual(before);
            expect((await mac.watch(MAC)).chat).toEqual(first);
        } finally {
            write.mockRestore();
        }
    });

    test('is made anew once its view is gone, which its device hears', async () => {
        const first = await start();
        await machine.daemon.bundles.projects.store.mutate(first.projectId, (content) => ({
            content: { ...content, views: content.views.filter((view) => view.id !== first.chatId) },
            result: undefined
        }));
        await machine.daemon.pruned();
        expect(mac.heard.at(-1)!.chat).toBeNull();

        const second = await start();
        expect(second.chatId).not.toBe(first.chatId);
        expect(mac.heard.at(-1)!.chat).toEqual(second);
    });

    test('goes with its device', async () => {
        await phone.watch(PHONE);
        const chat = resultOf(await phone.ask<HomeChat>('home.prepare', {}));
        expect(chatIds()).toEqual([chat.chatId]);
        phone.leave();
        await mac.watch(MAC);

        resultOf(await mac.ask('home.forget', { deviceId: PHONE.id }));
        await machine.daemon.bundles.home.chats.settled();

        expect(chatIds()).toEqual([]);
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

    test('hears its device and what stands there, writes that page, and shows the person only what they typed', async () => {
        await phone.watch(PHONE);
        await mac.watch(MAC);
        const chat = resultOf(await phone.ask<HomeChat>('home.prepare', {}));
        await machine.page(chat.chatId, { heading: 'A calm morning', cards: [card('builds', 'All builds pass', { wide: true })] });

        const answer = await machine.say(phone, chat, 'What is new?');

        expect(answer).toContain('"Pocket phone" (iphone, device phone-1)');
        expect(answer).toContain('the heading "A calm morning" and these cards: builds (first, wide) "All builds pass"');
        // What it hears is enough to lay the page out, without a read of its own.
        const revision = Number(/\(revision (\d+)\)/.exec(answer)?.[1]);
        expect((await machine.tool(chat.chatId, 'home_layout', { revision, cards: [{ id: 'builds' }] }))[0]).toStartWith('revision');
        const shown = machine.daemon.chats
            .get(chat.chatId)!
            .thread.list()
            .filter((item) => item.kind === 'user' || item.kind === 'note');
        expect(shown.map((item) => item.text)).toEqual(['What is new?']);
        expect(titles(phone.heard.at(-1))).toEqual(['All builds pass']);
        expect(titles(await mac.watch(MAC))).toEqual([]);
    });
});

describe('a page that fills while its agent works', () => {
    const heads = (...ids: string[]) => ids.map((id) => ({ id, column: 'first', title: `About ${id}` }));
    const shown = () => mac.heard.at(-1)!.document.cards.map(({ id, title, pending }) => [id, title, pending === true]);

    test('shows its cards at once, and each one as it is filled, also after another one failed', async () => {
        const { chatId } = await start();
        await mac.watch(MAC);

        const laid = await machine.layout(chatId, { devices: ['mac-1'], cards: heads('builds', 'news') });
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

        await machine.layout(chat.chatId, { devices: ['mac-1'], heading: '', cards: heads('train', 'news') });
        await machine.say(mac, chat, 'Never mind');
        expect(shown()).toEqual([['builds', 'All builds pass', false]]);
        expect(mac.heard.at(-1)!.document.heading?.title).toBe('A calm morning');

        await machine.layout(chat.chatId, { devices: ['mac-1'], cards: heads('builds', 'train', 'news') });
        await machine.tool(chat.chatId, 'home_fill', { devices: ['mac-1'], id: 'news', ui: 'It snows.' });
        await machine.say(mac, chat, 'That will do');
        expect(shown()).toEqual([
            ['builds', 'All builds pass', false],
            ['news', 'About news', false]
        ]);
    });

    test('gives back nothing old once another agent took a card off', async () => {
        const chat = await start();
        await mac.watch(MAC);
        await machine.page(chat.chatId, { devices: ['mac-1'], cards: [card('nu', 'Headlines'), card('tech', 'Gadgets')] });

        await machine.layout(chat.chatId, { devices: ['mac-1'], cards: [{ id: 'nu' }, ...heads('projects')] });
        await machine.daemon.bundles.machine.identity.setSwitches({ reachOpenProjects: true });
        await machine.tool('lexer', 'tool_run', { id: 'home_card', input: '{"devices":["mac-1"],"remove":"nu"}' });
        await machine.say(mac, chat, 'It stays empty');

        expect(shown()).toEqual([]);
    });

    test('keeps a card another agent wrote while the feed of the first was read', async () => {
        const chat = await start();
        await mac.watch(MAC);
        await machine.page(chat.chatId, { devices: ['mac-1'], cards: [card('news', 'Headlines')] });
        const site = Promise.withResolvers<string[]>();
        const asked = spyOn(machine.web, 'resolve').mockReturnValue(site.promise);
        const filling = machine.tool(chat.chatId, 'home_fill', {
            devices: ['mac-1'],
            id: 'news',
            ui: '$news = @Query("feed", {url: "https://news.example/rss.xml"})\n<Table rows={$news}><Column key="title"/></Table>'
        });
        await machine.daemon.until(() => asked.mock.calls.length > 0);
        machine.web.pages.set('https://news.example/rss.xml', { body: '<rss><channel><title>News</title><item><title>Rain</title></item></channel></rss>' });

        await machine.tool('lexer', 'tool_run', { id: 'home_card', input: JSON.stringify({ devices: ['mac-1'], card: card('news', 'Newer') }) });
        site.resolve(['93.184.216.34']);

        expect((await filling)[0]).toStartWith('refused\trev-conflict');
        expect(shown()).toEqual([['news', 'Newer', false]]);
    });

    test('gives back the card that went for one its agent never filled', async () => {
        const chat = await start();
        await mac.watch(MAC);
        await machine.page(chat.chatId, { devices: ['mac-1'], heading: 'The news', cards: [card('nu', 'Headlines'), card('tech', 'Gadgets')] });

        await machine.layout(chat.chatId, { devices: ['mac-1'], cards: [{ id: 'nu' }, { id: 'projects', column: 'first', title: 'Projects' }] });
        await machine.tool(chat.chatId, 'home_fill', { devices: ['mac-1'], id: 'projects', ui: '<Teleport/>' });
        await machine.say(mac, chat, 'It stays empty');

        expect(shown()).toEqual([
            ['nu', 'Headlines', false],
            ['tech', 'Gadgets', false]
        ]);
    });

    test('moves a card and keeps what it says, also when its agent laid the page out anew and filled nothing', async () => {
        const chat = await start();
        await mac.watch(MAC);
        await machine.page(chat.chatId, { devices: ['mac-1'], heading: 'The news', cards: [card('nu', 'Headlines'), card('tech', 'Gadgets')] });
        const places = () =>
            mac.heard.at(-1)!.document.cards.map(({ id, title, column, wide, pending }) => [id, title, column, wide ?? false, pending ?? false]);

        const kept = await machine.layout(chat.chatId, {
            devices: ['mac-1'],
            cards: [
                { id: 'tech', wide: true },
                { id: 'nu', column: 'second' }
            ]
        });
        expect(kept.join('\n')).not.toContain('empty');
        const afterMove = [
            ['tech', 'Gadgets', 'first', true, false],
            ['nu', 'Headlines', 'second', false, false]
        ];
        expect(places()).toEqual(afterMove);

        await machine.layout(chat.chatId, {
            devices: ['mac-1'],
            heading: 'Updating',
            cards: [
                { id: 'nu', column: 'first', wide: true, title: 'Loading' },
                { id: 'tech', column: 'second', title: 'Loading' }
            ]
        });
        await machine.say(mac, chat, 'Done');
        expect(places()).toEqual([
            ['nu', 'Headlines', 'first', true, false],
            ['tech', 'Gadgets', 'second', false, false]
        ]);
        expect(mac.heard.at(-1)!.document.heading?.title).toBe('The news');
    });

    test('is not taken over while none of its cards is filled', async () => {
        const { chatId } = await start();
        const { document } = await phone.watch(PHONE);
        await mac.watch(MAC);
        await machine.layout(chatId, { devices: ['mac-1'], cards: heads('builds', 'news') });

        expect(refusalOf(await phone.ask('home.take', { deviceId: PHONE.id, from: MAC.id, baseRev: document.rev }))).toBe('nothing-to-take');
        const offered = () => phone.heard.at(-1)?.devices.find(({ id }) => id === MAC.id)?.updatedAt ?? null;
        expect(offered()).toBeNull();

        await machine.tool(chatId, 'home_fill', { devices: ['mac-1'], id: 'news', ui: 'It snows.' });
        expect(offered()).not.toBeNull();
    });

    test('has no empty card after a restart, nor on a device that takes it over', async () => {
        const { chatId } = await start();
        const { document } = await phone.watch(PHONE);
        await mac.watch(MAC);
        await machine.layout(chatId, { devices: ['mac-1'], cards: heads('builds', 'news') });
        await machine.tool(chatId, 'home_fill', { devices: ['mac-1'], id: 'news', ui: 'It snows.' });

        const taken = resultOf(await phone.ask<HomeState>('home.take', { deviceId: PHONE.id, from: MAC.id, baseRev: document.rev }));
        expect(titles(taken)).toEqual(['About news']);

        await machine.restart();
        expect(titles(await machine.client().watch(MAC))).toEqual(['About news']);
    });

    test('gives back what stood there when the machine stops before its agent is done', async () => {
        const { chatId } = await start();
        await machine.page(chatId, { devices: ['mac-1'], heading: 'A calm morning', cards: [card('builds', 'All builds pass'), card('tech', 'Gadgets')] });

        await machine.layout(chatId, { devices: ['mac-1'], heading: 'Updating', cards: heads('train', 'news') });
        await machine.restart();
        const whole = await machine.client().watch(MAC);
        expect(titles(whole)).toEqual(['All builds pass', 'Gadgets']);
        expect(whole.document.heading?.title).toBe('A calm morning');

        await machine.layout(chatId, { devices: ['mac-1'], cards: heads('builds', 'train', 'news') });
        await machine.tool(chatId, 'home_fill', { devices: ['mac-1'], id: 'news', ui: 'It snows.' });
        await machine.restart();
        expect(titles(await machine.client().watch(MAC))).toEqual(['All builds pass', 'About news']);
    });

    test('goes back to no page that another version wrote over or that does not read', async () => {
        const { chatId } = await start();
        const file = join(machine.home, 'home.json');

        const rewritten = (change: (page: { rev: number; before: unknown; cards: unknown[] }) => void) => async () => {
            const stored = JSON.parse(await readFile(file, 'utf8'));
            change(stored.devices[0].page);
            await writeFile(file, JSON.stringify(stored));
        };

        for (const change of [
            (page: { rev: number; cards: unknown[] }) => {
                page.cards.pop();
                page.rev += 1;
            },
            (page: { before: unknown }) => {
                page.before = 'Groceries';
            }
        ]) {
            await machine.page(chatId, { devices: ['mac-1'], cards: [card('builds', 'All builds pass')] });
            await machine.layout(chatId, { devices: ['mac-1'], cards: heads('news') });
            await machine.restart(rewritten(change));
            expect(titles(await machine.client().watch(MAC))).toEqual([]);
        }
    });

    test('gives back what stood there when two agents laid it out and neither filled a card', async () => {
        const chat = await start();
        await mac.watch(MAC);
        await machine.page(chat.chatId, { devices: ['mac-1'], heading: 'A calm morning', cards: [card('builds', 'All builds pass')] });
        await machine.daemon.bundles.machine.identity.setSwitches({ reachOpenProjects: true });

        await machine.layout('lexer', { devices: ['mac-1'], heading: 'Lexing', cards: heads('parser') });
        await machine.layout(chat.chatId, { devices: ['mac-1'], cards: heads('news') });
        await machine.daemon.bundles.home.agent.settle('lexer');
        await machine.say(mac, chat, 'Never mind');

        expect(shown()).toEqual([['builds', 'All builds pass', false]]);
        expect(mac.heard.at(-1)!.document.heading?.title).toBe('A calm morning');
    });

    test('keeps what a later layout took off and called the page when the agent of an earlier one stops', async () => {
        const { chatId } = await start();
        await mac.watch(MAC);
        await machine.page(chatId, { devices: ['mac-1'], heading: 'A calm morning', cards: [card('news', 'Headlines')] });
        await machine.daemon.bundles.machine.identity.setSwitches({ reachOpenProjects: true });

        await machine.layout('lexer', { devices: ['mac-1'], cards: [{ id: 'news' }, ...heads('train')] });
        await machine.layout(chatId, { devices: ['mac-1'], heading: 'Travel', cards: [{ id: 'train' }] });
        machine.daemon.bundles.home.agent.settle('lexer');

        expect(shown()).toEqual([]);
        expect(mac.heard.at(-1)!.document.heading?.title).toBe('Travel');
    });

    test('leaves what another agent finished since as it is, also when that agent takes its own card off again', async () => {
        const { chatId } = await start();
        await mac.watch(MAC);
        await machine.page(chatId, { devices: ['mac-1'], heading: 'A calm morning', cards: [card('news', 'Old news'), card('tech', 'Gadgets')] });
        await machine.daemon.bundles.machine.identity.setSwitches({ reachOpenProjects: true });

        await machine.layout('lexer', { devices: ['mac-1'], cards: [{ id: 'tech' }, ...heads('parser')] });
        await machine.layout(chatId, { devices: ['mac-1'], heading: '', cards: [{ id: 'tech' }, { id: 'parser' }, ...heads('news')] });
        await machine.tool(chatId, 'home_fill', { devices: ['mac-1'], id: 'news', ui: 'It snows.' });
        await machine.layout(chatId, { devices: ['mac-1'], cards: [{ id: 'tech' }, { id: 'parser' }] });
        await machine.restart();

        const { document } = await machine.client().watch(MAC);
        expect(document.cards.map(({ title }) => title)).toEqual(['Gadgets']);
        expect(document.heading).toBeNull();
    });

    test('never holds more cards than fit after an agent that replaced them all stops', async () => {
        const { chatId } = await start();
        await mac.watch(MAC);
        const cards = Array.from({ length: HOME_MAX_CARDS }, (_, index) => ({ id: `card-${index}`, column: 'first' as const, title: 'Full', ui: 'Full.' }));
        machine.daemon.bundles.home.home.write(new Map([['mac-1', { heading: null, cards }]]));
        await machine.daemon.bundles.machine.identity.setSwitches({ reachOpenProjects: true });

        await machine.layout('lexer', { devices: ['mac-1'], cards: heads('parser') });
        await machine.tool(chatId, 'home_card', { devices: ['mac-1'], card: card('news', 'Headlines') });
        machine.daemon.bundles.home.agent.settle('lexer');

        expect(shown()).toEqual([['news', 'Headlines', false]]);
    });

    test('comes back in its own order after two agents that each left a card out', async () => {
        const { chatId } = await start();
        await mac.watch(MAC);
        await machine.page(chatId, { devices: ['mac-1'], cards: [card('builds', 'All builds pass'), card('news', 'Headlines'), card('tech', 'Gadgets')] });
        await machine.daemon.bundles.machine.identity.setSwitches({ reachOpenProjects: true });

        await machine.layout('lexer', { devices: ['mac-1'], cards: [{ id: 'news' }, { id: 'tech' }, ...heads('parser')] });
        await machine.layout(chatId, { devices: ['mac-1'], cards: [{ id: 'tech' }, { id: 'parser' }, ...heads('train')] });
        machine.daemon.bundles.home.agent.settle('lexer');
        machine.daemon.bundles.home.agent.settle(chatId);

        expect(shown().map(([id]) => id)).toEqual(['builds', 'news', 'tech']);
    });

    test('keeps what its agent filled before a layout that it left empty', async () => {
        const { chatId } = await start();
        await mac.watch(MAC);
        await machine.page(chatId, { devices: ['mac-1'], cards: [card('builds', 'All builds pass'), card('tech', 'Gadgets')] });

        await machine.layout(chatId, { devices: ['mac-1'], cards: heads('builds', 'news') });
        await machine.tool(chatId, 'home_fill', { devices: ['mac-1'], id: 'news', ui: 'It snows.' });
        await machine.layout(chatId, { devices: ['mac-1'], cards: heads('train') });
        machine.daemon.bundles.home.agent.settle(chatId);

        expect(shown().map(([, title]) => title)).toEqual(['All builds pass', 'About news']);
    });

    test('is not taken over by a device that saw it before a restart gave it back', async () => {
        const { chatId } = await start();
        await phone.watch(PHONE);
        await machine.page(chatId, { devices: ['mac-1', 'phone-1'], cards: [card('builds', 'All builds pass')] });
        await machine.layout(chatId, { devices: ['mac-1'], cards: heads('news') });
        const { rev } = (await mac.watch(MAC)).document;

        await machine.restart();
        const back = machine.client();
        expect((await back.watch(MAC)).document.rev).toBe(rev + 1);
        expect(machine.daemon.bundles.home.store.revision).toBe(rev + 1);
        expect(refusalOf(await back.ask('home.take', { deviceId: MAC.id, from: PHONE.id, baseRev: rev }))).toBe('rev-conflict');
    });

    test('keeps the new note of a card beside one its agent never filled', async () => {
        const chat = await start();
        await mac.watch(MAC);
        await machine.page(chat.chatId, { devices: ['mac-1'], cards: [card('builds', 'All builds pass', { note: 'Read at nine' })] });

        await machine.layout(chat.chatId, { devices: ['mac-1'], cards: [{ id: 'builds' }, ...heads('news')] });
        await machine.tool(chat.chatId, 'home_card', { devices: ['mac-1'], card: card('builds', 'All builds pass', { note: 'Read at ten' }) });
        await machine.say(mac, chat, 'That will do');

        expect(mac.heard.at(-1)!.document.cards.map(({ id, note }) => [id, note])).toEqual([['builds', 'Read at ten']]);
    });

    test('keeps no empty card of a terminal whose agent is done while its shell runs on', async () => {
        await mac.watch(MAC);
        const { sessions, bundles } = machine.daemon;
        const { store } = bundles.projects;
        const rev = await store.revision(machine.projects.parser);
        await store.save(
            machine.projects.parser,
            rev,
            canvasContent([chatNode('lexer', 'Rewrite the lexer', 0), { ...chatNode('shell', 'Shell', 600), kind: 'terminal' } as ProjectNode])
        );
        await sessions.create({ sessionId: 'shell', cols: 80, rows: 24, cwd: join(machine.root, 'parser') });
        const hook = (event: string, rest: Record<string, unknown> = {}) =>
            sessions.applyHook('claude', sessions.get('shell')!.hookToken, { hook_event_name: event, session_id: 'claude-1', ...rest });

        await hook('UserPromptSubmit');
        await machine.layout('shell', { devices: ['mac-1'], cards: heads('parser') });
        await hook('SessionStart', { source: 'compact' });
        await hook('Stop', { agent_id: 'explorer' });
        await hook('PostToolUse');
        expect(shown()).toEqual([['parser', 'About parser', true]]);

        await hook('Stop');
        expect(shown()).toEqual([]);

        // A CLI that reports nothing but the end of a turn leaves its status as it was.
        await machine.layout('shell', { devices: ['mac-1'], cards: heads('lexer') });
        expect(shown()).toEqual([['lexer', 'About lexer', true]]);
        await hook('Stop');
        expect(shown()).toEqual([]);
        expect(sessions.get('shell')!.exited).toBe(false);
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
        expect((await machine.layout(inChats, { cards: [] }))[0]).toStartWith('refused\tdevice-required');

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

        const { revision } = JSON.parse(await read()) as { revision: number };
        await run('home_layout', { revision, cards: [{ id: 'cart' }, { id: 'lexer', column: 'first', title: 'The lexer' }] });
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

    test('let a chat in Chats go on with the card it wrote, and hide that card from another one there', async () => {
        await start();
        const { store } = machine.daemon.bundles.projects;
        const { summary, document } = await store.openProject({ folder: store.scratchFolder });
        await store.save(summary.projectId, document.rev, {
            ...canvasContent([chatNode('trip', 'Plan a trip', 0), chatNode('taxes', 'File the taxes', 1)]),
            name: 'Chats'
        });
        const run = (chatId: string, name: string, input: object) =>
            machine.tool(chatId, 'tool_run', { id: name, input: JSON.stringify({ devices: ['mac-1'], ...input }) });

        await run('trip', 'home_card', { card: card('trip', 'Train or car') });
        expect((await run('taxes', 'home_fill', { id: 'trip', ui: 'Mine now.' }))[0]).toStartWith('refused\tcard-hidden');
        await run('trip', 'home_fill', { id: 'trip', title: 'By train', ui: 'Four hours.' });

        expect(titles(mac.heard.at(-1))).toEqual(['By train']);
    });

    test('hide a card again once the Home chat wrote over it, and name no project of a hidden one that moves', async () => {
        const { chatId } = await start();
        await mac.watch(MAC);
        const run = (name: string, input: unknown) => machine.tool('lexer', 'tool_run', { id: name, input: JSON.stringify(input) });
        await run('home_card', { devices: ['mac-1'], card: card('state', 'The lexer') });
        expect((await run('home_read', { device: 'mac-1' })).join('\n')).toContain('The lexer');

        await machine.tool(chatId, 'home_card', { devices: ['mac-1'], card: card('cart', 'The cart', { project: machine.projects.shop }) });
        await machine.tool(chatId, 'home_fill', { devices: ['mac-1'], id: 'state', title: 'The cart is broken', ui: 'Fix it.' });
        expect((await run('home_read', { device: 'mac-1' })).join('\n')).not.toContain('The cart is broken');

        await machine.closeProject(machine.projects.shop);
        const { revision } = machine.daemon.bundles.home.store;
        const moved = await run('home_layout', { devices: ['mac-1'], revision, cards: [{ id: 'cart', column: 'second' }, { id: 'state' }] });

        expect(moved[0]).toStartWith('revision');
        expect(mac.heard.at(-1)!.document.cards.map(({ id, column }) => [id, column])).toEqual([
            ['cart', 'second'],
            ['state', 'first']
        ]);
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

    test('lay out no page without the revision it was read at, nor one another agent wrote since', async () => {
        const { chatId } = await start();
        await mac.watch(MAC);
        await phone.watch(PHONE);
        const asked = resultOf(await phone.ask<HomeChat>('home.start', {}));
        const { revision } = JSON.parse((await machine.tool(chatId, 'home_read')).join('\n')) as { revision: number };

        const blind = await machine.tool(chatId, 'home_layout', { cards: [] });
        expect(blind[0]).toStartWith('refused\tbad-arguments');
        expect(blind[0]).toContain('home_read');

        await machine.tool(asked.chatId, 'home_card', { devices: ['mac-1'], card: card('other', 'By the other agent') });
        const late = await machine.tool(chatId, 'home_layout', { revision, cards: [{ id: 'mine', column: 'first', title: 'Mine' }] });
        expect(late[0]).toStartWith('refused\trev-conflict');
        expect(late[0]).toContain('home_read');
        expect(titles(await mac.watch(MAC))).toEqual(['By the other agent']);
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
