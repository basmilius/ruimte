import { CodedError } from '@adecore/agents';
import type { Area } from '../area.ts';
import { newScratchChat, type ScratchChatOptions } from '../chat/scratch-project.ts';
import type { Dispatcher } from '../dispatcher.ts';
import { newInlineChat, removeInlineChat, showInlineChat, type InlineChatHost } from '../projects/inline-chat.ts';
import { setProjectAccounts } from '../projects/project-accounts.ts';
import type { ProjectStore } from '../projects/project-store.ts';
import { countProjectOpened, countViewShown } from '../stats/usage-stats.ts';

export interface ProjectDeps {
    store: ProjectStore;
    /* How a chat of the scratch project is made: whether a person wrote in it, and whether the home lies in a checkout. */
    scratch: ScratchChatOptions;
    inline: InlineChatHost;
    /* A chat of Home is hidden as an inline one is, and is neither listed nor removed as one. */
    isHomeChat(chatId: string): boolean;
    reachOpenProjects(): boolean;
}

export function projectArea(deps: ProjectDeps): Area {
    const { store } = deps;

    return {
        name: 'project',
        sources: [store],
        handlers: (dispatcher) => registerRequests(dispatcher, deps),
        stop: [{ phase: 'end', label: 'Closing projects', run: () => store.closeAll() }]
    };
}

function registerRequests(dispatcher: Dispatcher, { store, scratch, inline, isHomeChat, reachOpenProjects }: ProjectDeps): void {
    const refuseHomeChat = (chatId: string): void => {
        if (isHomeChat(chatId)) {
            throw new CodedError('inline-chat-not-found', `${chatId} is a chat of Home, not an inline one`);
        }
    };

    dispatcher.register('project.sidebar', () => store.sidebar());
    dispatcher.register('project.list', async () => ({ projects: await store.list() }));

    dispatcher.register('project.watch', (_payload, client) => {
        // A channel that went while this was on its way would leave a watch nobody hears.
        if (client.closed !== true) {
            store.watchList(client.id);
        }
        return {};
    });

    dispatcher.register('project.unwatch', (_payload, client) => {
        store.unwatchList(client.id);
        return {};
    });

    dispatcher.register('project.referables', async () => {
        return reachOpenProjects() ? store.referables() : { projects: [] };
    });

    dispatcher.register('project.open', (payload, client) =>
        store.whileOpening(client.id, async () => {
            const opened = await store.openProject(payload);
            countProjectOpened(opened.summary.projectId);
            // Told after the open, so a client is only counted as watching a project it really got and is still there for.
            if (client.closed) {
                // Nobody may hold what this just loaded, and without a holder its watcher would stay.
                store.letGo(client.id, opened.summary.projectId);
            } else {
                store.hold(client.id, opened.summary.projectId);
            }
            return opened;
        })
    );

    dispatcher.register('project.save', async (payload, client) => ({
        rev: await store.save(payload.projectId, payload.baseRev, payload.content, payload.shared, client.id)
    }));

    dispatcher.register('project.save-local', async (payload) => {
        await store.saveLocal(payload.projectId, payload.local);
        countViewShown(
            payload.projectId,
            payload.local.activeViewId,
            (viewId) => store.index.viewsOf(payload.projectId)?.find((view) => view.id === viewId)?.kind ?? null
        );
        return {};
    });

    /* The project id is the payload's, not this client's: closing a project a person is not looking
       at is the same act, and the daemon is the only one that knows who else still has it open. */
    dispatcher.register('project.close', (payload, client) => store.closeProject(payload.projectId, client.id));

    dispatcher.register('project.closing', (payload, client) => store.closing(client.id, payload.projectId));

    // Switching to another project on the same machine. The daemon lets go, but the list does not move.
    dispatcher.register('project.release', (payload, client) => {
        store.letGo(client.id, payload.projectId);
        return {};
    });

    dispatcher.register('project.setIcon', async (payload) => ({ summary: await store.setIcon(payload) }));

    dispatcher.register('project.setViewImage', (payload) => store.setViewImage(payload));

    dispatcher.register('project.setIdentity', async (payload) => ({ summary: await store.setIdentity(payload) }));

    dispatcher.register('project.setAccounts', async (payload) => ({ accounts: await setProjectAccounts(store, payload) }));

    dispatcher.register('project.newChat', (payload) => newScratchChat(store, payload, scratch));

    dispatcher.register('project.newInlineChat', (payload) => newInlineChat(store, payload, inline));
    dispatcher.register('project.showInlineChat', async (payload) => {
        refuseHomeChat(payload.viewId);
        await showInlineChat(store, payload);
        return {};
    });
    dispatcher.register('project.removeInlineChat', async (payload) => {
        refuseHomeChat(payload.viewId);
        await removeInlineChat(store, payload, inline);
        return {};
    });

    dispatcher.register('project.delete', async (payload) => {
        await store.delete(payload.projectId, payload.removeFiles);
        return {};
    });
}
