import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ProviderAccountsService } from '@adecore/agents/providers';
import { fakeClaude, ManualClock, testAccounts, type FakeCli } from '@adecore/agents/testing';
import type { ChatInfo, HomeChat, HomeDevice, HomeState } from '@ruimte/contracts';
import { connectionHostOf, FakeChannel } from '../connection-test-helpers.ts';
import { connectionOpener } from '../connection.ts';
import { OWNER } from '../handlers/test-helpers.ts';
import { projectOverlays } from '../projects/overlays.ts';
import { projectLinks, UNSYNCED_WRITE_IO } from '../projects/project-file-test-helpers.ts';
import { ProjectStore } from '../projects/project-store.ts';
import { canvasContent, chatNode } from '../testing/canvas-content.ts';
import { bootTestDaemon, invokeTool, itemsOf, type TestDaemon } from '../testing/test-daemon.ts';
import { FakeWeb } from '../web/web-test-helpers.ts';

export const MAC: HomeDevice = { id: 'mac-1', name: 'Work Mac', kind: 'desktop' };
export const PHONE: HomeDevice = { id: 'phone-1', name: 'Pocket phone', kind: 'iphone' };

/* The fake CLI goes by how a prompt starts, which for a chat of Home is the line about its device. */
const claudeCli: FakeCli = (io) => {
    const program = fakeClaude(io);

    return {
        onLine: (line) => {
            const frame = JSON.parse(line) as { type: string; message?: { content: { text?: string }[] } };

            for (const block of frame.type === 'user' ? (frame.message?.content ?? []) : []) {
                block.text = /^(?:(?:tool|ask): .*|limit:\d+)$/m.exec(block.text ?? '')?.[0] ?? block.text;
            }

            program.onLine(JSON.stringify(frame));
        }
    };
};

export type Reply<T> = { ok: true; result: T } | { ok: false; error: { code: string; message: string } };

/* A client of the person as a socket has it: what it asks and the events of Home it hears. */
export interface HomeClient {
    ask<T>(type: string, payload: unknown): Promise<Reply<T>>;
    /* Watches as a device, and answers its Home. */
    watch(device: HomeDevice): Promise<HomeState>;
    heard: HomeState[];
    /* What the machine last told every client of a chat, attached or not. */
    statusOf(chatId: string): ChatInfo | undefined;
    leave(): void;
}

/* Every test opens a machine of its own, and flushing its projects to disk took most of that time on a Windows runner. */
function projectStoreOf(home: string): ProjectStore {
    return new ProjectStore(home, projectLinks(), projectOverlays(home), undefined, UNSYNCED_WRITE_IO);
}

/* A machine with two open projects, `parser` with the chat `lexer` in it and `shop` with the chat `cart`. */
export class HomeMachine {
    readonly clock = new ManualClock();
    readonly web = new FakeWeb();
    readonly root: string;
    readonly home: string;
    readonly projects: { parser: string; shop: string };
    daemon!: TestDaemon;
    private store: ProjectStore;
    private connect!: ReturnType<typeof connectionOpener>;
    private asked = 0;
    private accounts: ProviderAccountsService | undefined;

    private constructor(root: string, store: ProjectStore, projects: { parser: string; shop: string }) {
        this.root = root;
        this.home = join(root, 'home');
        this.store = store;
        this.projects = projects;
    }

    static async open(): Promise<HomeMachine> {
        const root = await mkdtemp(join(tmpdir(), 'ruimte-home-'));
        const home = join(root, 'home');
        const store = projectStoreOf(home);

        const project = async (name: string, chatId: string, title: string): Promise<string> => {
            const folder = join(root, name);
            await mkdir(folder);
            const { summary, document } = await store.openProject({ folder });
            await store.save(summary.projectId, document.rev, { ...canvasContent([chatNode(chatId, title, 0)]), name });

            return summary.projectId;
        };

        const machine = new HomeMachine(root, store, {
            parser: await project('parser', 'lexer', 'Rewrite the lexer'),
            shop: await project('shop', 'cart', 'Fix the cart')
        });
        await machine.boot();

        return machine;
    }

    /* Boots again with a second Claude account, `personal`, which reads none of what the first one wrote. */
    async withSecondAccount(): Promise<void> {
        const folder = join(this.root, 'personal');
        this.accounts = await testAccounts({
            home: this.home,
            env: { HOME: this.home, USERPROFILE: this.home },
            accounts: { personal: { kind: 'claude', label: 'Personal', home: folder } },
            folders: new Set([folder])
        });
        await this.restart();
    }

    async boot(): Promise<void> {
        this.daemon = await bootTestDaemon({ home: this.home, store: this.store, clock: this.clock, web: this.web, claudeCli, accounts: this.accounts });
        this.connect = connectionOpener(connectionHostOf(this.daemon.dispatcher, this.daemon.areas));
    }

    /* The machine as it comes back over the same home. `between` runs while it is down. */
    async restart(between: () => Promise<void> = async () => undefined): Promise<void> {
        await this.daemon.stop();
        this.store.closeAll();
        await between();
        this.store = projectStoreOf(this.home);
        await this.boot();
    }

    async close(): Promise<void> {
        await this.daemon.stop();
        this.store.closeAll();
        await rm(this.root, { recursive: true, force: true });
    }

    /* A person closes the project in the last window that has it. */
    async closeProject(projectId: string): Promise<void> {
        await this.store.closeProject(projectId, 'client-mac');
    }

    client(): HomeClient {
        const { dispatcher } = this.daemon;
        const channel = new FakeChannel();
        const { client } = this.connect(channel, OWNER);

        const ask = async <T>(type: string, payload: unknown): Promise<Reply<T>> => {
            const id = `request-${this.asked++}`;
            await dispatcher.handle(client, JSON.stringify({ id, type, payload }));

            return channel.frames.find((frame) => 'id' in frame && frame.id === id) as Reply<T>;
        };

        return {
            ask,
            get heard() {
                return channel.frames.flatMap((frame) => ('event' in frame && frame.event === 'home.changed' ? [frame.payload as HomeState] : []));
            },
            statusOf: (chatId) =>
                channel.frames
                    .flatMap((frame) => ('event' in frame && frame.event === 'chat.status' ? [(frame.payload as { info: ChatInfo }).info] : []))
                    .findLast((info) => info.chatId === chatId),
            leave: () => channel.fireClose(),
            watch: async (device) => resultOf(await ask<HomeState>('home.watch', { device }))
        };
    }

    /* A whole page as an agent writes one: laid out, then filled card by card. Answers the last call, or the first refusal. */
    async page(caller: string, { cards, ...input }: Record<string, unknown> & { cards: Record<string, unknown>[] }): Promise<string[]> {
        let said = await this.layout(caller, { ...input, cards: cards.map(({ ui: _ui, ...head }) => head) });

        for (const { id, ui } of cards) {
            if (ui !== undefined && !said[0]!.startsWith('refused')) {
                said = await this.tool(caller, 'home_fill', { ...(input.devices === undefined ? {} : { devices: input.devices }), id, ui });
            }
        }

        return said;
    }

    /* Lays a page out as an agent does that just read it. */
    layout(caller: string, input: Record<string, unknown>): Promise<string[]> {
        return this.tool(caller, 'home_layout', { revision: this.daemon.bundles.home.store.revision, ...input });
    }

    /* A tool as the agent of a chat calls it. */
    tool(caller: string, name: string, input: Record<string, unknown> = {}): Promise<string[]> {
        return invokeTool(this.daemon, caller, name, input);
    }

    /* Sends to the Home chat from a client and waits until its agent answered. The fake agent echoes all it was told. */
    async say(client: HomeClient, chat: HomeChat, text: string): Promise<string> {
        resultOf(await client.ask('chat.send', { chatId: chat.chatId, text }));
        await this.settled(chat.chatId);

        return this.lastAnswer(chat.chatId);
    }

    async settled(chatId: string): Promise<void> {
        await this.daemon.until(() => this.daemon.chats.get(chatId)?.info.activeTurnId === null);
    }

    lastAnswer(chatId: string): string {
        return (
            itemsOf(this.daemon, chatId)
                .flatMap((item) => (item.kind === 'assistant' ? [item.text] : []))
                .at(-1) ?? ''
        );
    }
}

export function resultOf<T>(reply: Reply<T>): T {
    if (!reply.ok) {
        throw new Error(`${reply.error.code}: ${reply.error.message}`);
    }

    return reply.result;
}

export function refusalOf(reply: Reply<unknown>): string {
    return reply.ok ? 'answered' : reply.error.code;
}

export function card(id: string, title: string, rest: Record<string, unknown> = {}): Record<string, unknown> {
    return { id, column: 'first', title, ui: `<Summary>${title}</Summary>`, ...rest };
}
