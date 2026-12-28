import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { CodedError } from '@adecore/agents';
import type { ChatCore } from '@adecore/agents/chat';
import type { AgentKind, HomeChat, ProjectChatView, ProjectNewChatPayload } from '@ruimte/contracts';
import { bestEffort } from '../best-effort.ts';
import { scratchProject } from '../chat/scratch-project.ts';
import { openerOf } from '../opener.ts';
import type { ProjectStore } from '../projects/project-store.ts';
import { newChatId } from '../projects/scratch-folder.ts';
import type { HomeStore } from './home-store.ts';

const HOME_CHAT_NAME = 'Home';

interface HomeChatsDeps {
    store: HomeStore;
    projects: ProjectStore;
    chats: Pick<ChatCore, 'create' | 'startingPoint'>;
    installed(): Promise<AgentKind[]>;
    insideCheckout(folder: string): Promise<boolean>;
}

/* What a chat is to Home: its one chat, a run of a routine in Chats, or neither. Only the first two see its tools. */
export type HomeRole = 'chat' | 'routine';

/* The one lasting chat every device asks from: a hidden chat view of the Chats project with a folder of its own. */
export class HomeChats {
    private readonly deps: HomeChatsDeps;
    /* Two devices that ask at once get the same chat. */
    private starting: Promise<HomeChat> | null = null;

    constructor(deps: HomeChatsDeps) {
        this.deps = deps;
    }

    /* Null before the first, and once its view is gone, after which the next start makes another. */
    get current(): HomeChat | null {
        const { store, projects } = this.deps;
        const { chat } = store;

        return chat !== null && projects.index.locate(chat.chatId)?.projectId === chat.projectId ? chat : null;
    }

    roleOf(chatId: string): HomeRole | null {
        const { projects } = this.deps;

        if (this.current?.chatId === chatId) {
            return 'chat';
        }

        const agent = projects.hiddenAgents.get(chatId);

        return agent !== undefined && openerOf(agent.openedBy).kind === 'routine' && projects.index.folderOf(agent.projectId) === projects.scratchFolder
            ? 'routine'
            : null;
    }

    start(payload: ProjectNewChatPayload): Promise<HomeChat> {
        this.starting ??= this.startOnce(payload).finally(() => {
            this.starting = null;
        });

        return this.starting;
    }

    private async startOnce(payload: ProjectNewChatPayload): Promise<HomeChat> {
        const { projects, chats } = this.deps;
        const { current } = this;

        if (current === null) {
            return await this.make(payload);
        }

        const { projectId, chatId } = current;
        await this.reopen(projectId);
        const view = projects.index.viewsOf(projectId)?.find((candidate): candidate is ProjectChatView => candidate.id === chatId && candidate.kind === 'chat');
        // Out of memory after a while without a window on it, and a message goes only to a chat that is in it.
        await chats.create({ chatId, cwd: join(projects.scratchFolder, chatId), provider: view?.node.provider, account: view?.node.account });

        return current;
    }

    /* A wake waits while its project is closed, so a chat a person asks something takes Chats out of Recent. */
    private async reopen(projectId: string): Promise<void> {
        const { projects } = this.deps;

        if (await projects.isClosed(projectId)) {
            await projects.openProject({ projectId });
        }
    }

    private async make(payload: ProjectNewChatPayload): Promise<HomeChat> {
        const { store, projects, chats, installed, insideCheckout } = this.deps;
        const { projectId } = await scratchProject(projects, insideCheckout);
        const provider = payload.provider ?? (await installed())[0];

        if (provider === undefined) {
            throw new CodedError('provider-not-installed', 'No agent is set up on this machine.');
        }

        await this.reopen(projectId);
        const chatId = newChatId();
        const cwd = join(projects.scratchFolder, chatId);
        await mkdir(cwd);
        const account = payload.account === undefined ? {} : { account: payload.account };
        const view: ProjectChatView = { kind: 'chat', id: chatId, name: HOME_CHAT_NAME, node: { cwd, provider, ...account }, hidden: true };
        const before = store.chat;
        const chat = { projectId, chatId };

        try {
            await projects.mutate(projectId, (content) => ({ content: { ...content, views: [...content.views, view] }, result: undefined }));
            // Known as the Home chat before its CLI starts, which hears about Home as it does.
            store.setChat(chat);
            const { selection, runtimeMode } = chats.startingPoint(provider);
            await chats.create({ chatId, provider, ...account, cwd, selection, ...(runtimeMode === undefined ? {} : { runtimeMode }) });
        } catch (e) {
            await this.unmake(chat, before, cwd);
            throw e;
        }

        return chat;
    }

    /* Takes back what a chat that could not be made left, each part whether or not another fails. */
    private async unmake({ projectId, chatId }: HomeChat, before: HomeChat | null, cwd: string): Promise<void> {
        const { store, projects } = this.deps;

        await bestEffort('Forgetting a Home chat', (async () => store.setChat(before))());

        await bestEffort(
            'Removing the view of a Home chat',
            projects.mutate(projectId, (content) => ({
                content: { ...content, views: content.views.filter((candidate) => candidate.id !== chatId) },
                result: undefined
            }))
        );

        await bestEffort('Removing the folder of a Home chat', rm(cwd, { recursive: true, force: true }));
    }
}
