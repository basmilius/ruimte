import { mkdir, rm, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { CodedError } from '@adecore/agents';
import type { ChatCore } from '@adecore/agents/chat';
import {
    chatActivity,
    type AgentKind,
    type ChatCreatePayload,
    type ChatInfo,
    type HomeChat,
    type HomePreparePayload,
    type ProjectChatView,
    type ProjectNewChatPayload
} from '@ruimte/contracts';
import { bestEffort } from '../best-effort.ts';
import { scratchProject } from '../chat/scratch-project.ts';
import { errorText } from '../error-text.ts';
import { openerOf } from '../opener.ts';
import type { ProjectStore } from '../projects/project-store.ts';
import { newChatId } from '../projects/scratch-folder.ts';
import type { ChatPlace, HomeStore } from './home-store.ts';

const HOME_CHAT_NAME = 'Home';

interface HomeChatsDeps {
    store: HomeStore;
    projects: ProjectStore;
    chats: Pick<ChatCore, 'create' | 'get' | 'readChatInfo' | 'startingPoint'>;
    installed(): Promise<AgentKind[]>;
    insideCheckout(folder: string): Promise<boolean>;
    /* Ends the CLI of a chat and removes its record. */
    end(chatId: string): Promise<void>;
    /* Whether a chat still waits on an agent it started, or on a person at one of its cards. */
    owed(chatId: string): boolean;
    /* A device has other chats than before. */
    moved(): void;
}

/* What a chat is to Home: one a device asked something in or is about to, a run of a routine in Chats, or neither. Only the first two see its tools. */
export type HomeRole = 'chat' | 'routine';

/* How a new chat starts; whatever is left out is what a new chat of its CLI starts with. */
type Opening = Pick<ChatCreatePayload, 'provider' | 'account' | 'selection' | 'runtimeMode'>;

/* The default account by its name, since a start without one takes the account a person put first. */
function openingFrom({ provider, account = provider, selection, runtimeMode }: ChatInfo): Opening {
    return { provider, account, selection, runtimeMode };
}

/*
 * The chats of Home, hidden chat views of the Chats project with a folder each. A device has the one it last asked
 * something in (`chat`) and an empty one that waits for its next question (`next`). A question makes that one the
 * chat, and the one before it goes once it has nothing left to do.
 */
export class HomeChats {
    private readonly deps: HomeChatsDeps;
    /* One at a time, so two windows of a device that ask at once get the same chat. */
    private last: Promise<unknown> = Promise.resolve();
    /* The chats that are being made or wait for the choice they were made for, which stand among the ones that leave until then. */
    private readonly held = new Set<string>();
    /* The chats that go on under another account and the forks that take them over, which stay until that is done. */
    private readonly continuing = new Set<string>();

    constructor(deps: HomeChatsDeps) {
        this.deps = deps;
    }

    /* The chats of a device whose view still stands. `leaving` are the ones that made place for another and are not done. */
    of(deviceId: string): { chat: HomeChat | null; next: HomeChat | null; leaving: HomeChat[] } {
        const { store } = this.deps;
        const device = store.device(deviceId);
        const leaving = store.leaving.filter((chat) => chat.deviceId === deviceId && !this.held.has(chat.chatId) && this.standing(chat) !== null);

        return {
            chat: this.standing(device?.chat),
            next: this.standing(device?.next),
            leaving: leaving.map(({ projectId, chatId }) => ({ projectId, chatId }))
        };
    }

    /* The device a chat of Home works for; null for any other chat. */
    deviceOf(chatId: string): string | null {
        const { store } = this.deps;
        const device = store.devices.find(({ chat, next }) => chat?.chatId === chatId || next?.chatId === chatId);

        return device?.id ?? store.leaving.find((leaving) => leaving.chatId === chatId)?.deviceId ?? null;
    }

    has(chatId: string): boolean {
        return this.deviceOf(chatId) !== null;
    }

    isLeaving(chatId: string): boolean {
        return this.deps.store.leaving.some((leaving) => leaving.chatId === chatId);
    }

    /* Every chat of Home, by id. */
    get ids(): string[] {
        return this.chatsKept.map(({ chatId }) => chatId);
    }

    private get chatsKept(): HomeChat[] {
        const { devices, leaving } = this.deps.store;

        return [...devices.flatMap(({ chat, next }) => [chat, next]), ...leaving].flatMap((chat) => (chat == null ? [] : [chat]));
    }

    roleOf(chatId: string): HomeRole | null {
        const { projects } = this.deps;

        if (this.has(chatId)) {
            return 'chat';
        }

        const agent = projects.hiddenAgents.get(chatId);

        return agent !== undefined && openerOf(agent.openedBy).kind === 'routine' && projects.index.folderOf(agent.projectId) === projects.scratchFolder
            ? 'routine'
            : null;
    }

    /* The chat this device asked something in, loaded so it takes a message, or a new one where there is none. */
    start(deviceId: string, payload: ProjectNewChatPayload): Promise<HomeChat> {
        return this.alone(async () => {
            const { chat } = this.of(deviceId);

            if (chat !== null) {
                await this.load(chat);

                return chat;
            }

            return await this.make(deviceId, 'chat', payload);
        });
    }

    /*
     * The empty chat for the next question of this device. It starts the way the last one did, and is made anew for
     * another CLI, since a chat keeps the one it was made with. That one keeps the mode, which a CLI without it runs
     * as the next narrower one it has, or a person who picked Supervised would find another CLI in Full access.
     */
    prepare(deviceId: string, { provider, selection }: HomePreparePayload): Promise<HomeChat> {
        return this.alone(async () => {
            const { chat, next } = this.of(deviceId);

            if (next !== null) {
                const { provider: current, runtimeMode } = await this.load(next);

                if (provider === undefined || provider === current) {
                    return next;
                }

                return await this.make(deviceId, 'next', { provider, selection, runtimeMode });
            }

            const opening = await this.openingOf(chat);

            return provider === undefined
                ? await this.makeLike(deviceId, 'next', opening)
                : await this.make(deviceId, 'next', { provider, selection, runtimeMode: opening.runtimeMode });
        });
    }

    /*
     * Asks a choice on a card in a chat of its own, which starts the way the empty one would. That one stays with the
     * prompt box, whose question may be on its way there. A chat whose choice was not sent goes again. Where it cannot
     * start that way the choice is refused, since a person picked what it runs on.
     */
    async askApart<Answer>(deviceId: string, send: (chatId: string) => Promise<Answer>): Promise<Answer> {
        const { chatId } = await this.alone(async () => {
            const { chat, next } = this.of(deviceId);
            const like = next ?? chat;

            // Loaded, since an empty chat has no record while the machine never closed it, and one that cannot be read refuses the choice.
            return await this.make(deviceId, null, like === null ? {} : openingFrom(await this.load(like)));
        });

        try {
            const answer = await send(chatId);
            this.asked(chatId);

            return answer;
        } finally {
            this.held.delete(chatId);
            this.sweepSoon();
        }
    }

    /*
     * Goes on with a chat under another account, which may make a fork. For a chat of Home `work` is handed what puts
     * that fork in its place, and neither of the two goes until the work is done.
     */
    async goOn<Result>(chatId: string, work: (tookOver: ((fork: HomeChat) => void) | null) => Promise<Result>): Promise<Result> {
        if (!this.has(chatId)) {
            return await work(null);
        }

        const kept = [chatId];

        // In turn, since a sweep that runs now may be about to remove it.
        const deviceId = await this.alone(async () => {
            this.continuing.add(chatId);

            return this.deviceOf(chatId);
        });

        const tookOver =
            deviceId === null
                ? null
                : (fork: HomeChat): void => {
                      kept.push(fork.chatId);
                      this.continuing.add(fork.chatId);
                      this.replace(chatId, fork, deviceId);
                  };

        try {
            return await work(tookOver);
        } finally {
            for (const id of kept) {
                this.continuing.delete(id);
            }

            this.sweepSoon();
        }
    }

    /* A person's message went into the thread of a chat, which makes the one that waited for it the chat of its device. */
    asked(chatId: string): void {
        const { store, moved } = this.deps;
        const device = store.devices.find(({ next }) => next?.chatId === chatId);
        const apart = this.held.has(chatId) ? store.leaving.find((leaving) => leaving.chatId === chatId) : undefined;

        if (device?.next != null) {
            store.setChats(device.id, { chat: device.next, next: null });
        } else if (apart !== undefined && store.device(apart.deviceId) !== null) {
            store.setChats(apart.deviceId, { chat: { projectId: apart.projectId, chatId } });
        } else {
            return;
        }

        moved();
        this.sweepSoon();
    }

    /* Removes the chats that made place for another and are done, whenever one of them may be. */
    sweepSoon(): void {
        void bestEffort(
            'Removing the chats Home is done with',
            this.alone(() => this.sweep())
        );
    }

    /* Resolves once every chat that was asked for or is on its way out is. */
    async settled(): Promise<void> {
        await this.last;
    }

    private replace(chatId: string, fork: HomeChat, deviceId: string): void {
        const { store, moved } = this.deps;
        const device = store.devices.find(({ chat }) => chat?.chatId === chatId);

        if (device !== undefined) {
            store.setChats(device.id, { chat: fork });
        } else {
            // Something else was asked since, so the fork goes as well once it is done.
            store.leave([{ ...fork, deviceId }]);
        }

        moved();
    }

    private alone<T>(work: () => Promise<T>): Promise<T> {
        const mine = this.last.then(work, work);
        this.last = mine.catch(() => undefined);

        return mine;
    }

    private standing(chat: HomeChat | null | undefined): HomeChat | null {
        return chat != null && this.deps.projects.index.locate(chat.chatId)?.projectId === chat.projectId ? { ...chat } : null;
    }

    private viewOf({ projectId, chatId }: HomeChat): ProjectChatView | undefined {
        return this.deps.projects.index
            .viewsOf(projectId)
            ?.find((candidate): candidate is ProjectChatView => candidate.id === chatId && candidate.kind === 'chat');
    }

    /* A folder of its own, or that of the chat it took over. */
    private folderOf(chat: HomeChat): string {
        return this.viewOf(chat)?.node.cwd ?? join(this.deps.projects.scratchFolder, chat.chatId);
    }

    /* Out of memory after a while without a window on it, and a message goes only to a chat that is in it. */
    private async load(chat: HomeChat): Promise<ChatInfo> {
        await this.reopen(chat.projectId);
        const { chats } = this.deps;
        const node = this.viewOf(chat)?.node;
        // Only for one without a record, which would start in Full access otherwise.
        const start = node?.provider === undefined ? undefined : chats.startingPoint(node.provider);

        return await chats.create({
            chatId: chat.chatId,
            cwd: this.folderOf(chat),
            provider: node?.provider,
            account: node?.account,
            selection: start?.selection,
            runtimeMode: start?.runtimeMode
        });
    }

    private async openingOf(chat: HomeChat | null): Promise<Opening> {
        const info = chat === null ? null : await this.deps.chats.readChatInfo(chat.chatId).catch(() => null);

        return info === null ? {} : openingFrom(info);
    }

    /* Makes a chat that starts as another one did, or with only its mode where that cannot start anymore. */
    private async makeLike(deviceId: string, place: ChatPlace | null, opening: Opening): Promise<HomeChat> {
        try {
            return await this.make(deviceId, place, opening);
        } catch (e) {
            if (opening.provider === undefined) {
                throw e;
            }

            console.warn('The next chat of Home could not start as the last one did:', errorText(e));

            return await this.make(deviceId, place, { runtimeMode: opening.runtimeMode });
        }
    }

    /* A wake waits while its project is closed, so a chat a person asks something takes Chats out of Recent. */
    private async reopen(projectId: string): Promise<void> {
        const { projects } = this.deps;

        if (await projects.isClosed(projectId)) {
            await projects.openProject({ projectId });
        }
    }

    /* Without a place the chat stays held, for whoever made it to let go. */
    private async make(deviceId: string, place: ChatPlace | null, opening: Opening): Promise<HomeChat> {
        const { store, projects, chats, installed, insideCheckout, moved } = this.deps;
        const { projectId } = await scratchProject(projects, insideCheckout);
        const provider = opening.provider ?? (await installed())[0];

        if (provider === undefined) {
            throw new CodedError('provider-not-installed', 'No agent is set up on this machine.');
        }

        await this.reopen(projectId);
        const chatId = newChatId();
        const cwd = join(projects.scratchFolder, chatId);
        const account = opening.account === undefined ? {} : { account: opening.account };
        const view: ProjectChatView = { kind: 'chat', id: chatId, name: HOME_CHAT_NAME, node: { cwd, provider, ...account }, hidden: true };
        const chat = { projectId, chatId };
        // Kept as one that leaves until it works, so it counts as a chat of Home before its CLI starts and nobody is told of one that fails.
        store.leave([{ ...chat, deviceId }]);
        this.held.add(chatId);

        try {
            await mkdir(cwd);
            await projects.mutate(projectId, (content) => ({ content: { ...content, views: [...content.views, view] }, result: undefined }));
            const start = chats.startingPoint(provider, opening.selection);
            const runtimeMode = opening.runtimeMode ?? start.runtimeMode;
            await chats.create({ chatId, provider, ...account, cwd, selection: start.selection, ...(runtimeMode === undefined ? {} : { runtimeMode }) });

            if (place !== null) {
                store.setChats(deviceId, { [place]: chat });
                this.held.delete(chatId);
            }
        } catch (e) {
            this.held.delete(chatId);
            await bestEffort('Ending a Home chat', this.deps.end(chatId));
            await bestEffort('Removing the view of a Home chat', this.dropView(chat));
            await bestEffort('Removing the folder of a Home chat', rm(cwd, { recursive: true, force: true }));
            await bestEffort('Forgetting a Home chat', (async () => store.left(chatId))());
            throw e;
        }

        moved();
        this.sweepSoon();

        return chat;
    }

    private async sweep(): Promise<void> {
        const { store, chats, owed, end, moved } = this.deps;

        for (const chat of [...store.leaving]) {
            const { chatId } = chat;

            if (this.held.has(chatId) || this.continuing.has(chatId)) {
                continue;
            }

            const folder = this.folderOf(chat);

            if (this.standing(chat) !== null) {
                if (owed(chatId)) {
                    continue;
                }

                // Only a loaded chat knows what it still has to do.
                const info = chats.get(chatId)?.info ?? (await this.load(chat).catch(() => null));

                if (info !== null && (chatActivity(info) !== 'settled' || info.resumeAt !== undefined)) {
                    continue;
                }

                await end(chatId);
                await this.dropView(chat);
            }

            store.left(chatId);

            // What its agent made for the person in there stays, and so does a folder another chat took over.
            if (!this.chatsKept.some((kept) => this.folderOf(kept) === folder)) {
                await bestEffort('Removing the empty folder of a Home chat', rmdir(folder));
            }

            moved();
        }
    }

    private async dropView({ projectId, chatId }: HomeChat): Promise<void> {
        await this.deps.projects.mutate(projectId, (content) => ({
            content: { ...content, views: content.views.filter((candidate) => candidate.id !== chatId) },
            result: undefined
        }));
    }
}
