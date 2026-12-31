import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ManualClock } from '@adecore/agents/testing';
import type { ChatSendResult, ChatUiLinkReading, ChatUiQueryReading, HomeCard, HomeChat } from '@ruimte/contracts';
import { z } from 'zod';
import { HOME_BLOCKS_NOTE } from '../context/context-note.ts';
import { HOME_ROWS, HOME_SOURCE_ARGS } from '../context/ui-source-args.ts';
import { turnsOf } from '../testing/test-daemon.ts';
import { homeCardOf } from './home-cards.ts';
import type { HomeChats } from './home-chat.ts';
import { HomeReadings } from './home-readings.ts';
import { HomeStore } from './home-store.ts';
import { card, HomeMachine, MAC, refusalOf, resultOf, type HomeClient, type Reply } from './home-test-helpers.ts';
import { Home } from './home.ts';

const AGENTS =
    '$agents = @Query("agents", {})\n<EntityList><Each items={$agents} as="agent"><Entry label={agent.title}><Node id={agent.id}>{agent.project}</Node></Entry></Each></EntityList>';

let machine: HomeMachine;
let mac: HomeClient;
let chat: HomeChat;

/* For the groups that ask a machine something; the others would boot a daemon for nothing. */
function withMachine(): void {
    beforeEach(async () => {
        machine = await HomeMachine.open();
        mac = machine.client();
        await mac.watch(MAC);
        chat = resultOf(await mac.ask<HomeChat>('home.prepare', {}));
    });

    afterEach(() => machine.close());
}

/* Puts a card on the Mac as a chat of Home does, and answers it as the client draws it. */
async function put(id: string, ui: string, rest: Record<string, unknown> = {}): Promise<HomeCard> {
    const written = await machine.tool(chat.chatId, 'home_card', { devices: ['mac-1'], card: card(id, id, { ui, ...rest }) });
    expect(written[0]).toStartWith('revision');

    return mac.heard.at(-1)!.document.cards.find((candidate) => candidate.id === id)!;
}

async function read({ id, revision }: HomeCard, query: string): Promise<ChatUiQueryReading> {
    return resultOf(await mac.ask<ChatUiQueryReading>('home.query', { deviceId: MAC.id, cardId: id, revision, query }));
}

async function follow({ id, revision, block }: HomeCard, type: string): Promise<ChatUiLinkReading> {
    const node = block.nodes.find((candidate) => candidate.type === type)!;

    return resultOf(await mac.ask<ChatUiLinkReading>('home.link', { deviceId: MAC.id, cardId: id, revision, nodeId: node.id }));
}

/* Presses the only choice of a card. */
async function choose({ id, revision, block }: HomeCard, rest: Record<string, unknown> = {}): Promise<Reply<ChatSendResult>> {
    const choice = block.nodes.flatMap((node) => node.children).find((node) => node.type === 'Choice')!;

    return await mac.ask('home.choose', { deviceId: MAC.id, cardId: id, revision, choiceId: choice.id, ...rest });
}

/* The whole blocks the note of Home shows an agent, without the tags it only names. */
function shownBlocks(): string[] {
    return [...HOME_BLOCKS_NOTE.matchAll(/`(<[^`]+>)`/g)].map(([, markup]) => markup!).filter((markup) => markup.includes('</') || markup.endsWith('/>'));
}

/* The chat the last choice went to. */
async function asked(): Promise<HomeChat> {
    return (await mac.watch(MAC)).chat!;
}

async function working(chatId: string): Promise<void> {
    await machine.daemon.chats.create({ chatId, provider: 'claude', cwd: machine.root });
    await machine.daemon.chats.send(chatId, 'slow');
    await machine.daemon.until(() => machine.daemon.chats.get(chatId)?.info.agentSessionId !== null);
}

describe('the blocks an agent of Home hears of', () => {
    test('are taken as the note writes them, and each draws something', async () => {
        const sources = '$runs = @Query("routines", {})\n$news = @Query("feed", { url: "https://example.com/feed.xml" })\n';
        const shown = shownBlocks();

        for (const [index, ui] of shown.entries()) {
            const stored = { id: `shown-${index}`, column: 'first' as const, title: 'Shown', ui: sources + ui };
            const { block } = homeCardOf(stored as Parameters<typeof homeCardOf>[0]);

            expect({ ui, diagnostics: block.diagnostics }).toEqual({ ui, diagnostics: [] });
            expect(block.nodes).not.toBeEmpty();
        }

        expect(shown.length).toBeGreaterThan(5);
    });
});

describe('what a card reads', () => {
    withMachine();

    test('is the agents of every open project with the project they are in, read again after ten seconds', async () => {
        await working('lexer');
        const agents = await put('agents', AGENTS);
        const first = await read(agents, '$agents');

        // The Home chat itself is never one of them.
        expect(first).toMatchObject({
            state: 'fresh',
            value: [{ id: 'lexer', title: 'Rewrite the lexer', kind: 'chat', state: 'working', projectId: machine.projects.parser, project: 'parser' }]
        });

        await working('cart');
        expect(await read(agents, '$agents')).toEqual(first);

        await machine.clock.advance(10_000);
        const second = await read(agents, '$agents');
        expect((second.value as Array<{ id: string }>).map(({ id }) => id).sort()).toEqual(['cart', 'lexer']);
    });

    test('is refused for a card that was written again, and for a project that closed since', async () => {
        const old = await put('state', '$git = @Query("git.status", {})\n<Tag>{$git.branch}</Tag>', { project: machine.projects.parser });
        const now = await put('state', '$git = @Query("git.status", {})\n<Summary>{$git.branch}</Summary>', { project: machine.projects.parser });

        expect(await read(old, '$git')).toMatchObject({ state: 'refused', code: 'block-stale' });

        await machine.closeProject(machine.projects.parser);
        expect(await read(now, '$git')).toMatchObject({ state: 'refused', code: 'project-not-open' });
    });

    test('never reaches the agent that wrote it, which may not look into the project it names', async () => {
        await working('lexer');
        const agents = await put('agents', AGENTS, { project: machine.projects.parser });
        await read(agents, '$agents');

        const printed = (await machine.tool(chat.chatId, 'home_read', { device: 'mac-1' })).join('\n');
        expect(printed).toContain('@Query');
        expect(printed).not.toContain('Rewrite the lexer');

        const reached = await machine.tool(chat.chatId, 'node_list', { project: machine.projects.parser });
        expect(reached[0]).toStartWith('refused');
    });

    test('holds nothing of a project that closed, neither in a kept reading nor in the choice that prints it', async () => {
        await machine.daemon.bundles.machine.identity.setSwitches({ reachOpenProjects: true });
        await working('lexer');
        const { parser } = machine.projects;
        const everywhere = await put('all', '$agents = @Query("agents", {})\n<Choices><Choice context={$agents[0].title}>Look at this</Choice></Choices>');
        const named = await put(
            'one',
            `$agents = @Query("agents", {project: "${parser}"})\n<Choices><Choice context={$agents[0].title}>Look at this</Choice></Choices>`
        );
        const [all, one] = [await read(everywhere, '$agents'), await read(named, '$agents')];
        expect([all, one]).toMatchObject([{ value: [{ id: 'lexer' }] }, { value: [{ id: 'lexer' }] }]);

        await machine.closeProject(parser);

        expect(await read(everywhere, '$agents')).toMatchObject({ state: 'fresh', value: [] });
        expect(await read(named, '$agents')).toMatchObject({ state: 'refused', code: 'project-not-open' });
        expect(refusalOf(await choose(everywhere, { reads: { $agents: all.readId! } }))).toBe('stale-read');
        expect(refusalOf(await choose(named, { reads: { $agents: one.readId! } }))).toBe('project-not-open');
        expect(turnsOf(machine.daemon, chat.chatId)).toEqual([]);
    });

    test('refuses a list that names things and says nothing about them', async () => {
        const list = (last: string) => `<EntityList><Entry label="Weather"/><Entry label="Trains">${last}</Entry></EntityList>`;
        const bare = await machine.tool(chat.chatId, 'home_card', { devices: ['mac-1'], card: card('today', 'Today', { ui: list('') }) });

        expect(bare[0]).toStartWith('refused\tbad-ui');
        await put('today', list('On time'));
    });

    test('names the sources there are to an agent that made one up', async () => {
        const ui = '$rows = @Query("repositories", {})\n<Tag>{@Count($rows)}</Tag>';
        const refused = await machine.tool(chat.chatId, 'home_card', { devices: ['mac-1'], card: card('today', 'Today', { ui }) });

        expect(refused[0]).toStartWith('refused\tbad-ui');
        expect(refused.join('\n')).toContain('The sources are projects {');
    });

    test('says how to filter to an agent that put it in a name', async () => {
        const ui = '$rows = @Query("projects", {})\n$some = @Filter($rows, row, row.state == "open")\n<Tag>{@Count($some)}</Tag>';
        const refused = await machine.tool(chat.chatId, 'home_card', { devices: ['mac-1'], card: card('today', 'Today', { ui }) });

        expect(refused.join('\n')).toContain('items={@Filter(');
        await put('today', '$rows = @Query("projects", {days: 1})\n<Tag>{@Count(@Filter($rows, row, row.state == "open"))}</Tag>');
    });

    test('reads a feed the agent may name only once it answers', async () => {
        const news = 'https://news.example/rss.xml';
        const ui = `$news = @Query("feed", {url: "${news}", limit: 1})\n<Table rows={$news}><Column key="title"/></Table>`;
        const guessed = await machine.tool(chat.chatId, 'home_card', { devices: ['mac-1'], card: card('news', 'News', { ui }) });
        expect(guessed[0]).toStartWith('refused\tfeed-failed');
        expect(guessed.join('\n')).toContain(news);

        machine.web.pages.set(news, {
            body: '<rss><channel><title>News</title><item><title>Rain</title></item><item><title>Wind</title></item></channel></rss>'
        });
        await machine.clock.advance(60_000);
        const written = await put('news', ui);

        const filtered = await machine.tool(chat.chatId, 'home_card', {
            devices: ['mac-1'],
            card: card('calm', 'Calm', { ui: ui.replace('limit: 1', 'limit: 1, without: ["rain"]') })
        });
        expect(filtered.join('\n')).not.toContain('warning');
        expect(
            await read(
                mac.heard.at(-1)!.document.cards.find(({ id }) => id === 'calm')!,
                '$news'
            )
        ).toMatchObject({ value: [{ title: 'Wind' }] });
        const useless = await machine.tool(chat.chatId, 'home_card', {
            devices: ['mac-1'],
            card: card('other', 'Other', { ui: ui.replace('limit: 1', 'without: ["snow"]') })
        });
        expect(useless.join('\n')).toContain('without takes no item out');

        const left = '<rss><channel><title>News</title><item><title>Snow</title><pubDate>Thu, 01 Jan 1970 00:00:00 GMT</pubDate></item></channel></rss>';
        machine.web.pages.set('https://news.example/left.xml', { body: left });
        await machine.clock.advance(61 * 24 * 60 * 60_000);
        const old = { devices: ['mac-1'], card: card('left', 'Left', { ui: ui.replace('rss.xml', 'left.xml') }) };
        const refused = await machine.tool(chat.chatId, 'home_card', old);
        expect(refused[0]).toStartWith('refused\tfeed-old');
        expect(refused.join('\n')).toContain('1970-01-01');
        expect((await machine.tool(chat.chatId, 'home_card', old))[0]).toStartWith('revision');

        expect(await read(written, '$news')).toMatchObject({ state: 'fresh', value: [{ title: 'Rain', source: 'News' }] });
    });

    test('never reads a feed whose address what a person picks would change', async () => {
        const news = 'https://news.example/rss.xml';
        machine.web.pages.set(news, { body: '<rss><channel><title>News</title><item><title>Rain</title></item></channel></rss>' });
        const ui = `$pick = ""\n$news = @Query("feed", {url: "${news}" + $pick})\n<Table rows={$news}><Column key="title"/></Table>`;
        const refused = await machine.tool(chat.chatId, 'home_card', { devices: ['mac-1'], card: card('news', 'News', { ui }) });

        expect(refused[0]).toStartWith('refused\tbad-ui');
        expect(refused.join('\n')).toContain('$news needs its feed url written out');
    });

    test('needs a project that is open here and is not Chats', async () => {
        for (const project of [chat.projectId, 'nowhere']) {
            const refused = await machine.tool(chat.chatId, 'home_card', { devices: ['mac-1'], card: card('state', 'State', { project }) });
            expect(refused[0]).toStartWith('refused\tproject-not-open');
            // The agent may not know the other projects, so it is told of the switch and not of their names.
            expect(refused.join('\n')).not.toContain('parser');
        }

        const missing = await machine.tool(chat.chatId, 'home_card', {
            devices: ['mac-1'],
            card: card('state', 'State', { ui: '$git = @Query("git.status", {})\n<Tag>{$git.branch}</Tag>' })
        });
        expect(missing[0]).toStartWith('refused\tbad-ui');
    });
});

describe('what a person does on a card', () => {
    withMachine();

    test('opens a node of any open project, and none of a project that closed', async () => {
        const link = await put('link', '<Node id="cart">The cart</Node>');

        expect(await follow(link, 'Node')).toMatchObject({ state: 'chip', projectId: machine.projects.shop, label: 'Fix the cart' });

        await machine.closeProject(machine.projects.shop);
        expect(await follow(link, 'Node')).toMatchObject({ state: 'plain', code: 'target-unavailable' });
    });

    test('sends a choice as their next question, with the device and the card for its agent alone', async () => {
        const plan = await put('plan', '<Choices><Choice context="Start with the lexer">Start now</Choice></Choices>', { title: 'A plan for today' });

        resultOf(await choose(plan));
        const { chatId } = await asked();
        await machine.daemon.until(() => turnsOf(machine.daemon, chatId).some((turn) => turn.state === 'done'));

        const sent = machine.daemon.chats
            .get(chatId)!
            .thread.list()
            .flatMap((item) => (item.kind === 'user' ? [item.text] : []));
        expect(sent).toEqual(['Start now\n\nStart with the lexer']);
        expect(machine.lastAnswer(chatId)).toContain('"Work Mac" (desktop, device mac-1), where the person pressed a choice on the card "A plan for today"');

        await put('plan', '<Summary>Done</Summary>');
        expect(refusalOf(await choose(plan))).toBe('block-stale');
    });

    test('sends a choice that prints no reading, also while agents may not reach other projects', async () => {
        const plan = await put('plan', '$agents = @Query("agents", {})\n<Tag>{@Count($agents)}</Tag>\n<Choices><Choice>Start now</Choice></Choices>');

        resultOf(await choose(plan));
    });

    test('leaves Chats under Recent when the card of a press without a request id was written again', async () => {
        const plan = await put('plan', '<Choices><Choice>Start now</Choice></Choices>');
        await put('plan', '<Summary>Started</Summary>');
        await machine.closeProject(chat.projectId);

        expect(refusalOf(await choose(plan))).toBe('block-stale');

        expect(await machine.daemon.bundles.projects.store.isClosed(chat.projectId)).toBe(true);
    });

    test('answers a choice that is sent again with what the first one did, also once the card changed and after a restart', async () => {
        const plan = await put('plan', '<Choices><Choice>Start now</Choice></Choices>');
        const first = resultOf(await choose(plan, { requestId: 'press-1' }));
        const { chatId } = await asked();
        await machine.settled(chatId);
        await put('plan', '<Summary>Started</Summary>');

        expect(resultOf(await choose(plan, { requestId: 'press-1' }))).toEqual(first);

        await machine.restart();
        mac = machine.client();
        await mac.watch(MAC);

        expect(resultOf(await choose(plan, { requestId: 'press-1' }))).toMatchObject({ turnId: first.turnId! });
        resultOf(await mac.ask('home.start', {}));
        expect(turnsOf(machine.daemon, chatId)).toHaveLength(1);
        // Another press is a choice of its own.
        expect(refusalOf(await choose(plan, { requestId: 'press-2' }))).toBe('block-stale');
    });

    test('answers it so too when the chat that had the choice is gone', async () => {
        const plan = await put('plan', '<Choices><Choice>Start now</Choice></Choices>');
        const first = resultOf(await choose(plan, { requestId: 'press-1' }));
        const { chatId } = await asked();
        await machine.settled(chatId);
        const other = resultOf(await mac.ask<HomeChat>('home.prepare', {}));
        await machine.say(mac, other, 'Something else');
        await machine.daemon.bundles.home.chats.settled();
        expect(machine.daemon.chats.get(chatId)).toBeUndefined();

        await machine.restart();
        mac = machine.client();
        await mac.watch(MAC);

        expect(resultOf(await choose(plan, { requestId: 'press-1' }))).toEqual(first);
        expect((await mac.watch(MAC)).chat).toEqual(other);
    });

    test('asks each of two choices pressed at once in a chat of its own', async () => {
        const plan = await put('plan', '<Choices><Choice>Start now</Choice></Choices>');
        await Promise.all([choose(plan, { requestId: 'press-1' }), choose(plan, { requestId: 'press-2' })]);

        const last = await asked();
        expect(last.chatId).not.toBe(chat.chatId);
        expect(turnsOf(machine.daemon, last.chatId)).toHaveLength(1);
    });

    test('asks a choice pressed while a question is on its way from the prompt box apart from it', async () => {
        const plan = await put('plan', '<Choices><Choice>Start now</Choice></Choices>');
        resultOf(await mac.ask('chat.configure', { chatId: chat.chatId, runtimeMode: 'supervised' }));
        resultOf(await choose(plan));
        const pressed = await asked();
        expect(pressed.chatId).not.toBe(chat.chatId);
        expect(machine.daemon.chats.get(pressed.chatId)!.info.runtimeMode).toBe('supervised');

        await machine.say(mac, chat, 'What is new?');

        expect(turnsOf(machine.daemon, chat.chatId)).toHaveLength(1);
        expect((await mac.watch(MAC)).chat).toEqual(chat);
    });

    test('asks a choice under the account of the prompt box, and refuses it once that one is off', async () => {
        await machine.withSecondAccount();
        mac = machine.client();
        await mac.watch(MAC);
        const { accounts } = machine.daemon.bundles.providers;
        await accounts.reorder('claude', ['personal', 'claude']);
        const plan = await put('plan', '<Choices><Choice>Start now</Choice></Choices>');

        resultOf(await choose(plan));
        const pressed = await asked();
        const info = await machine.daemon.chats.readChatInfo(pressed.chatId);
        expect(info).not.toBeNull();
        expect(info!.account).toBeUndefined();

        await accounts.save({ ...accounts.snapshot().accounts, claude: { kind: 'claude', enabled: false } });
        expect(refusalOf(await choose(plan))).toBe('account-unavailable');
        expect(await asked()).toEqual(pressed);
    });

    test('asks a choice the way of an empty chat the machine never wrote down, and refuses it while that one does not read', async () => {
        await machine.withSecondAccount();
        mac = machine.client();
        await mac.watch(MAC);
        resultOf(await mac.ask('home.prepare', {}));
        resultOf(await mac.ask('chat.configure', { chatId: chat.chatId, account: 'personal' }));
        await machine.say(mac, chat, 'What is new?');
        const next = resultOf(await mac.ask<HomeChat>('home.prepare', {}));
        const plan = await put('plan', '<Choices><Choice>Start now</Choice></Choices>');
        const folder = join(machine.home, 'chats');
        const record = join(folder, `${next.chatId}.json`);

        await machine.restart(async () => {
            for (const name of (await readdir(folder)).filter((entry) => entry.startsWith(next.chatId))) {
                await rm(join(folder, name), { recursive: true });
            }

            await writeFile(record, 'cut off');
        });
        mac = machine.client();
        expect((await mac.watch(MAC)).next).toEqual(next);
        expect(refusalOf(await choose(plan))).toBe('chat-unreadable');
        expect(await asked()).toEqual(chat);

        await rm(record);
        resultOf(await choose(plan));
        const pressed = await asked();
        expect(pressed).not.toEqual(chat);
        expect((await machine.daemon.chats.readChatInfo(pressed.chatId))?.account).toBe('personal');
    });

    test('never sends what a card read to an agent that may not reach other projects', async () => {
        await working('lexer');
        const plan = await put('plan', '$agents = @Query("agents", {})\n<Choices><Choice context={$agents[0].title}>Look at this</Choice></Choices>');

        expect(refusalOf(await choose(plan))).toBe('projects-not-reachable');
        expect(turnsOf(machine.daemon, chat.chatId)).toEqual([]);

        await machine.daemon.bundles.machine.identity.setSwitches({ reachOpenProjects: true });
        resultOf(await choose(plan));
        const { chatId } = await asked();
        await machine.daemon.until(() => machine.lastAnswer(chatId).includes('Rewrite the lexer'));
    });
});

describe('a choice whose readings take a while', () => {
    /* Presses a choice and runs `meanwhile` before its readings are in. */
    async function pressed(
        meanwhile: (store: HomeStore, turnOff: () => void) => void,
        whileStarting: (close: () => void) => void = () => undefined
    ): Promise<{ outcome: string; sent: string[] }> {
        const store = new HomeStore(undefined, () => 0);
        store.meet(MAC);
        const stored = {
            id: 'plan',
            column: 'first' as const,
            title: 'Plan',
            ui: '$agents = @Query("agents", {})\n<Choices><Choice>{$agents[0].title}</Choice></Choices>'
        };
        store.write(new Map([[MAC.id, { heading: null, cards: [stored] }]]));
        const reading = Promise.withResolvers<unknown[]>();
        const sent: string[] = [];
        const parser = { projectId: 'parser', name: 'Parser', folder: '/work/parser' };
        let open = [parser];
        let reachable = true;

        const readings = new HomeReadings({
            sources: { agents: { args: HOME_SOURCE_ARGS.agents, result: z.array(HOME_ROWS.agents), read: () => reading.promise } },
            openProjects: async () => open,
            link: () => Promise.reject(new Error('Not asked for in this test')),
            clock: new ManualClock()
        });

        const home = new Home({
            store,
            chats: {
                of: () => ({ chat: null, next: null, leaving: [] }),
                has: () => true,
                askApart: async (_deviceId: string, send: (chatId: string) => Promise<ChatSendResult>) => {
                    whileStarting(() => {
                        open = [];
                    });

                    return await send('home');
                }
            } as unknown as HomeChats,
            readings,
            reachable: () => reachable,
            send: async (_chatId, text) => {
                sent.push(text);

                return { queued: false };
            },
            sentUnder: () => null,
            now: () => 0
        });
        const { block, revision } = homeCardOf(stored);
        const choiceId = block.nodes[0]!.children[0]!.id;
        const choosing = home.choose({ deviceId: MAC.id, cardId: 'plan', revision, choiceId });
        meanwhile(store, () => {
            reachable = false;
        });
        reading.resolve([{ projectId: 'parser', project: 'Parser', id: 'lexer', title: 'Rewrite the lexer', kind: 'chat', cli: 'claude', state: 'working' }]);
        const outcome = await choosing.then(
            () => 'sent',
            (error: { code: string }) => error.code
        );

        return { outcome, sent };
    }

    test('is not sent once a project it read closed while the chat for it was made', async () => {
        expect(
            await pressed(
                () => undefined,
                (close) => close()
            )
        ).toEqual({ outcome: 'stale-read', sent: [] });
    });

    test('is sent only while its card stands and agents may still reach the projects it read', async () => {
        expect(await pressed(() => undefined)).toEqual({ outcome: 'sent', sent: ['Rewrite the lexer'] });
        expect(await pressed((_store, turnOff) => turnOff())).toEqual({ outcome: 'projects-not-reachable', sent: [] });
        expect(await pressed((store) => store.write(new Map([[MAC.id, { heading: null, cards: [] }]])))).toEqual({ outcome: 'block-stale', sent: [] });
    });
});
