import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { ChatSendResult, ChatUiLinkReading, ChatUiQueryReading, HomeCard, HomeChat } from '@ruimte/contracts';
import { turnsOf } from '../testing/test-daemon.ts';
import { homeCardOf } from './home-cards.ts';
import type { HomeChats } from './home-chat.ts';
import type { HomeReadings } from './home-readings.ts';
import { HomeStore } from './home-store.ts';
import { card, HomeMachine, MAC, refusalOf, resultOf, type HomeClient, type Reply } from './home-test-helpers.ts';
import { Home } from './home.ts';
import { PromptDevices } from './prompt-devices.ts';

const AGENTS =
    '$agents = @Query("agents", {})\n<EntityList><Each items={$agents} as="agent"><Entry label={agent.title}><Node id={agent.id}>{agent.project}</Node></Entry></Each></EntityList>';

let machine: HomeMachine;
let mac: HomeClient;
let chat: HomeChat;

beforeEach(async () => {
    machine = await HomeMachine.open();
    mac = machine.client();
    chat = resultOf(await mac.ask<HomeChat>('home.start', {}));
    await mac.watch(MAC);
});

afterEach(() => machine.close());

/* Puts a card on the Mac as the Home chat does, and answers it as the client draws it. */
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

async function working(chatId: string): Promise<void> {
    await machine.daemon.chats.create({ chatId, provider: 'claude', cwd: machine.root });
    await machine.daemon.chats.send(chatId, 'slow');
    await machine.daemon.until(() => machine.daemon.chats.get(chatId)?.info.agentSessionId !== null);
}

describe('what a card reads', () => {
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
    test('opens a node of any open project, and none of a project that closed', async () => {
        const link = await put('link', '<Node id="cart">The cart</Node>');

        expect(await follow(link, 'Node')).toMatchObject({ state: 'chip', projectId: machine.projects.shop, label: 'Fix the cart' });

        await machine.closeProject(machine.projects.shop);
        expect(await follow(link, 'Node')).toMatchObject({ state: 'plain', code: 'target-unavailable' });
    });

    test('sends a choice to the Home chat as their message, with the device and the card for its agent alone', async () => {
        const plan = await put('plan', '<Choices><Choice context="Start with the lexer">Start now</Choice></Choices>', { title: 'A plan for today' });

        resultOf(await choose(plan));
        await machine.daemon.until(() => turnsOf(machine.daemon, chat.chatId).some((turn) => turn.state === 'done'));

        const sent = machine.daemon.chats
            .get(chat.chatId)!
            .thread.list()
            .flatMap((item) => (item.kind === 'user' ? [item.text] : []));
        expect(sent).toEqual(['Start now\n\nStart with the lexer']);
        expect(machine.lastAnswer(chat.chatId)).toContain(
            '"Work Mac" (desktop, device mac-1), where the person pressed a choice on the card "A plan for today"'
        );

        await put('plan', '<Summary>Done</Summary>');
        expect(refusalOf(await choose(plan))).toBe('block-stale');
    });

    test('answers a choice that is sent again with what the first one did, also once the card changed and after a restart', async () => {
        const plan = await put('plan', '<Choices><Choice>Start now</Choice></Choices>');
        const first = resultOf(await choose(plan, { requestId: 'press-1' }));
        await machine.settled(chat.chatId);
        await put('plan', '<Summary>Started</Summary>');

        expect(resultOf(await choose(plan, { requestId: 'press-1' }))).toEqual(first);

        await machine.restart();
        mac = machine.client();
        await mac.watch(MAC);

        expect(resultOf(await choose(plan, { requestId: 'press-1' }))).toMatchObject({ turnId: first.turnId! });
        expect(turnsOf(machine.daemon, chat.chatId)).toHaveLength(1);
        // Another press is a choice of its own.
        expect(refusalOf(await choose(plan, { requestId: 'press-2' }))).toBe('block-stale');
    });

    test('never sends what a card read to an agent that may not reach other projects', async () => {
        await working('lexer');
        const plan = await put('plan', '$agents = @Query("agents", {})\n<Choices><Choice context={$agents[0].title}>Look at this</Choice></Choices>');

        expect(refusalOf(await choose(plan))).toBe('projects-not-reachable');
        expect(turnsOf(machine.daemon, chat.chatId)).toEqual([]);

        await machine.daemon.bundles.machine.identity.setSwitches({ reachOpenProjects: true });
        resultOf(await choose(plan));
        await machine.daemon.until(() => machine.lastAnswer(chat.chatId).includes('Rewrite the lexer'));
    });
});

describe('a choice whose readings take a while', () => {
    /* Presses a choice and runs `meanwhile` before its readings are in. */
    async function pressed(meanwhile: (store: HomeStore, turnOff: () => void) => void): Promise<{ outcome: string; sent: string[] }> {
        const store = new HomeStore(undefined, () => 0);
        store.meet(MAC);
        const stored = {
            id: 'plan',
            column: 'first' as const,
            title: 'Plan',
            ui: '$agents = @Query("agents", {})\n<Choices><Choice>{$agents[0].title}</Choice></Choices>'
        };
        store.write(new Map([[MAC.id, { heading: null, cards: [stored] }]]));
        const reading = Promise.withResolvers<{ label: string; context: string }>();
        const sent: string[] = [];
        let reachable = true;

        const home = new Home({
            store,
            chats: { current: null, start: async () => ({ projectId: 'chats', chatId: 'home' }) } as unknown as HomeChats,
            prompts: new PromptDevices(),
            readings: { choice: () => reading.promise } as unknown as HomeReadings,
            reachable: () => reachable,
            send: async (_chatId, text) => {
                sent.push(text);

                return { queued: false };
            },
            sentUnder: () => null,
            now: () => 0
        });
        const choosing = home.choose({ deviceId: MAC.id, cardId: 'plan', revision: homeCardOf(stored).revision, choiceId: 'any' });
        meanwhile(store, () => {
            reachable = false;
        });
        reading.resolve({ label: 'Rewrite the lexer', context: 'Rewrite the lexer' });
        const outcome = await choosing.then(
            () => 'sent',
            (error: { code: string }) => error.code
        );

        return { outcome, sent };
    }

    test('is sent only while its card stands and agents may still reach the projects it read', async () => {
        expect(await pressed(() => undefined)).toEqual({ outcome: 'sent', sent: ['Rewrite the lexer'] });
        expect(await pressed((_store, turnOff) => turnOff())).toEqual({ outcome: 'projects-not-reachable', sent: [] });
        expect(await pressed((store) => store.write(new Map([[MAC.id, { heading: null, cards: [] }]])))).toEqual({ outcome: 'block-stale', sent: [] });
    });
});
