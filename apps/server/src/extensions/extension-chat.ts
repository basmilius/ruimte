import { KeyedSerializer } from '@adecore/utils/async';
import type { ActionRegistry } from '@ruimte/actions';
import type { RuntimeMode } from '@ruimte/contracts';
import { agentCallOf, extensionActionCall, type ServerActionContext } from '../actions/context.ts';
import type { AgentHost } from '../agent-calls/host.ts';
import type { ExtensionChatsPort, StartedExtensionChat } from './calls/call.ts';
import { chatWorktree } from './chat-worktree.ts';
import { outputOf } from './machine-actions.ts';
import { ExtensionRefusal } from './refusal.ts';

/* One start with a worktree at a time per project, so two that name one new branch share the worktree the first made. */
const worktreeStarts = new KeyedSerializer();

interface ExtensionChatDeps {
    host: AgentHost;
    actions: Pick<ActionRegistry<ServerActionContext>, 'execute'>;
    folderOf(projectId: string): string | null;
    projectOfFolder(folder: string): string | null;
    /* The mode the person picked for new chats; undefined until a client ever said one. */
    pickedMode(): RuntimeMode | undefined;
    /* Takes the chat view out of the sidebar as one this extension draws, which leaves it an ordinary chat otherwise. */
    markDrawn(projectId: string, viewId: string, extensionId: string): Promise<void>;
}

/*
 * Started as Voice starts one, by the extension actor: under the person's own CLI, an AI Chat, in the mode the extension
 * names or else the one the person picked for new chats, and with no canvas a view of its own. `check` goes along into the action, which calls it after each of its own awaits, so a turn off while it
 * waits makes nothing. With a `folder` it starts in the project the machine knows there, as a view of that project,
 * since an extension is trusted code that a person chose to run.
 */
export function extensionChatStarter({ host, actions, folderOf, projectOfFolder, pickedMode, markDrawn }: ExtensionChatDeps): ExtensionChatsPort['start'] {
    return async (id, start, check) => {
        const elsewhere = start.folder === undefined ? null : projectOfFolder(start.folder);

        if (start.folder !== undefined && elsewhere === null) {
            throw new ExtensionRefusal('not-found', `No project in ${start.folder} on this machine`);
        }

        const projectId = elsewhere ?? start.projectId;
        // A canvas and a node beside it belong to the project the request came from, and a chat the extension draws stands on none.
        const { viewId, beside } = elsewhere === null && start.hidden !== true ? start : { viewId: undefined, beside: undefined };
        const { provider, title, prompt, mode = pickedMode(), model, effort, worktree } = start;

        if (worktree !== undefined && elsewhere !== null) {
            throw new ExtensionRefusal('invalid-input', 'agents.start: a worktree is one of the project in front, so leave out folder');
        }

        const folder = folderOf(projectId);

        if (folder === null) {
            throw new ExtensionRefusal('not-found', `No project ${projectId} on this machine`);
        }

        const kind = provider ?? (await host.starts.installedAgents())[0];

        if (kind === undefined) {
            throw new ExtensionRefusal('unavailable', 'No agent is set up on this machine');
        }

        check();

        const call = extensionActionCall(host, { projectId, folder, standing: 'outside', canvasId: viewId ?? null }, id);

        call.context.stillAllowed = check;

        const started = async (): Promise<StartedExtensionChat> => {
            const place = worktree === undefined ? null : await chatWorktree(agentCallOf(call), folder, worktree);

            check();

            const result = await actions.execute(
                'agent.start',
                {
                    provider: kind,
                    terminal: false,
                    ...(prompt === undefined ? {} : { prompt }),
                    ...(title === undefined ? {} : { title }),
                    ...(mode === undefined ? {} : { mode }),
                    ...(model === undefined ? {} : { model }),
                    ...(effort === undefined ? {} : { effort }),
                    ...(viewId === undefined ? {} : { viewId }),
                    ...(beside === undefined ? {} : { beside }),
                    ...place?.start
                },
                call
            );
            const { nodeId, worktree: made } = outputOf(result);

            return { nodeId, worktree: (await place?.got(made)) ?? null };
        };
        const chat = worktree === undefined ? await started() : await worktreeStarts.run(projectId, started);

        if (start.hidden === true) {
            await markDrawn(projectId, chat.nodeId, id);
        }

        return chat;
    };
}
