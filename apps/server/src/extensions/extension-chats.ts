import type { ChatCore } from '@adecore/agents/chat';
import type { AgentLineageStore } from '@adecore/agents/coordination';
import type { ChatProvider } from '@adecore/agents/providers';
import { extensionSetChatNote, type ChatInfo, type ModelSelection } from '@ruimte/contracts';
import type { AgentHost } from '../agent-calls/host.ts';
import { selectionForOpening } from '../agent-calls/model.ts';
import type { AgentForkHost } from '../chat/fork.ts';
import type { ProjectChatSearch } from '../chat/project-search.ts';
import { projectPathsOf, type CheckoutOf } from '../git/project-paths.ts';
import { openerOf } from '../opener.ts';
import type { PlanStore } from '../plans/plan-store.ts';
import type { ExtensionChatsPort } from './calls/call.ts';
import { ExtensionRefusal } from './refusal.ts';

interface ExtensionChatControlDeps {
    chats: Pick<ChatCore, 'create' | 'hasStored' | 'get' | 'send' | 'cancel' | 'unqueue' | 'configure' | 'compact' | 'turnDiff'>;
    lineage: Pick<AgentLineageStore, 'startedBy'>;
    starts: Pick<AgentHost['starts'], 'provider'>;
    forks: AgentForkHost | undefined;
    summarize(chatId: string): Promise<{ turnId: string }>;
    plans: Pick<PlanStore, 'read'>;
    search: Pick<ProjectChatSearch, 'search'>;
    checkoutOf: CheckoutOf;
}

/* A search of an extension stops by no id, and is no client's to stop. */
const SEARCHER = 'extension';

/* A model and its effort as the composer names them. */
function wordsOf(provider: ChatProvider, { model, options }: ModelSelection): string {
    const known = provider.catalog.list().find(({ slug }) => slug === model);
    const effort = known?.options.find(({ id }) => id === 'effort');
    const choice = effort?.type === 'select' ? effort.choices.find(({ id }) => id === options.effort) : undefined;

    return `${known?.name ?? model}${choice === undefined ? '' : `, effort ${choice.label}`}`;
}

/*
 * What an extension does to a chat beside reading it, on the chats as a person drives them. Which chat it may touch and when is
 * weighed before, in `calls/chats.ts`; none of this touches the mode, the account, an approval or a question.
 */
export function extensionChatControl({
    chats,
    lineage,
    starts,
    forks,
    summarize,
    plans,
    search,
    checkoutOf
}: ExtensionChatControlDeps): Omit<ExtensionChatsPort, 'list' | 'read' | 'start' | 'run' | 'stream'> {
    const infoOf = (chatId: string): ChatInfo => {
        const session = chats.get(chatId);

        if (session === undefined) {
            throw new ExtensionRefusal('not-found', `No chat ${chatId} runs on this machine`);
        }

        return session.info;
    };
    // A chat nobody opened since the machine started is on disk alone, and one that never was gets no empty record here.
    const load = async (chatId: string): Promise<ChatInfo> => {
        if (await chats.hasStored(chatId)) {
            await chats.create({ chatId });
        }

        return infoOf(chatId);
    };

    return {
        state: async (chatId) => {
            // `activeTurnId` and not the core's `busy`, which leaves out a turn the CLI opened itself.
            const { activeTurnId, forkOf } = await load(chatId);
            const opener = lineage.startedBy(chatId);
            const from = opener === null ? null : openerOf(opener);

            return { working: activeTurnId !== null, startedBy: from?.kind === 'extension' ? from.id : null, forkOf: forkOf?.chatId ?? null };
        },
        send: async (chatId, text) => {
            await load(chatId);

            return chats.send(chatId, text);
        },
        stop: (chatId) => chats.cancel(chatId),
        unqueue: (chatId, turnId) => {
            const waiting = infoOf(chatId).queue?.find((message) => message.turnId === turnId);

            if (waiting === undefined) {
                return false;
            }

            chats.unqueue(chatId, waiting.id);

            return true;
        },
        configure: (chatId, { model, effort }, by) => {
            const { provider, selection } = infoOf(chatId);
            const chosen = selectionForOpening(starts.provider(provider), true, model, effort, selection);

            if (chosen === undefined) {
                return;
            }

            const next = chats.configure({ chatId, selection: chosen }).selection;

            // The composer only shows what the chat runs on now, and what a model costs is the person's to know about.
            if (!Bun.deepEquals(next, selection)) {
                chats.get(chatId)?.addNote('info', extensionSetChatNote(by, wordsOf(starts.provider(provider), next)));
            }
        },
        compact: (chatId) => chats.compact(chatId),
        fork: async (chatId, { turnId, title }) => {
            if (forks === undefined) {
                throw new ExtensionRefusal('unavailable', 'This machine forks no chat');
            }

            // Without an opener, so it stands beside the original as one a person makes, under the original's mode.
            return forks.fork({ chatId, turnId, ...(title === undefined ? {} : { title }) });
        },
        summarize,
        turnDiff: async (chatId, turnId, folder) => {
            if (chats.get(chatId)?.thread.get(turnId)?.kind !== 'turn') {
                throw new ExtensionRefusal('not-found', `The chat ${chatId} has no turn ${turnId}`);
            }

            const diff = await chats.turnDiff(chatId, turnId);

            if (diff === null) {
                return null;
            }

            const checkout = await checkoutOf(infoOf(chatId).cwd).catch(() => null);

            // Without the checkout nothing says which files of the project these are, or whether they are of it at all.
            if (checkout === null) {
                throw new ExtensionRefusal('unavailable', `The folder the chat ${chatId} worked in is gone`);
            }

            const named = await projectPathsOf(folder, checkout.main, checkoutOf);

            return { ...diff, files: diff.files.map((file) => ({ ...file, path: named(file.path) })) };
        },
        search: (projectId, query, limit) =>
            search.search({ projectId, query, searchId: crypto.randomUUID(), ...(limit === undefined ? {} : { limit }) }, SEARCHER),
        plans: (chatId) => plans.read(chatId)
    };
}
