import type { ProvenanceFileChat } from '@ruimte/contracts';
import { fileId, type GitItem, type GitTreeGroup } from '@/files/git-tree';

/* The chats with uncommitted lines in a changed file, by `fileId`. A file a person changed, or nobody knows, is not in it. */
export type ChatsByFile = ReadonlyMap<string, readonly ProvenanceFileChat[]>;

export const NO_CHATS: ChatsByFile = new Map();

/* Whose changes a file holds. Two chats in one file stand apart, since staging goes by the file. */
type Origin = { kind: 'chat' | 'possible'; chatId: string } | { kind: 'shared' | 'unknown' };

export function chatsOf(chats: ChatsByFile, item: GitItem): readonly ProvenanceFileChat[] {
    return item.entry.group === 'conflicts' ? [] : (chats.get(fileId(item.cwd, item.entry.path)) ?? []);
}

function originOf(chats: ChatsByFile, item: GitItem): Origin {
    const [first, ...others] = chatsOf(chats, item);

    if (first === undefined) {
        return { kind: 'unknown' };
    }

    if (others.length > 0) {
        return { kind: 'shared' };
    }

    return { kind: first.via === 'tool' ? 'chat' : 'possible', chatId: first.chatId };
}

/* The files that hold the work of one chat alone: the ones it is sure to have written, and the ones that is a guess for. */
export function filesOfChat(items: readonly GitItem[], chats: ChatsByFile, chatId: string): { certain: GitItem[]; possible: GitItem[] } {
    const of = (kind: Origin['kind']): GitItem[] =>
        items.filter((item) => {
            const origin = originOf(chats, item);

            return origin.kind === kind && 'chatId' in origin && origin.chatId === chatId;
        });

    return { certain: of('chat'), possible: of('possible') };
}

/* Every chat with work in these files, in the order the files name them. */
export function chatIdsIn(items: readonly GitItem[], chats: ChatsByFile): string[] {
    return [...new Set(items.flatMap((item) => chatsOf(chats, item).map((chat) => chat.chatId)))];
}

interface ChatGroupLabels {
    conflicts: string;
    shared: string;
    possible: string;
    unknown: string;
    unversioned: string;
    chat(chatId: string): string;
}

/* The list by chat: what waits on a person, a group per chat, then what no single chat can be named for. */
export function chatGroups(items: readonly GitItem[], chats: ChatsByFile, labels: ChatGroupLabels): GitTreeGroup[] {
    const originIs =
        (kind: Origin['kind']) =>
        (item: GitItem): boolean =>
            originOf(chats, item).kind === kind;
    const certain = items.flatMap((item) => {
        const origin = originOf(chats, item);

        return origin.kind === 'chat' ? [origin.chatId] : [];
    });

    return [
        { id: 'conflicts', label: labels.conflicts, group: 'conflicts', holds: (item) => item.entry.group === 'conflicts' },
        ...[...new Set(certain)].map((chatId): GitTreeGroup => {
            const own = new Set(filesOfChat(items, chats, chatId).certain.map(({ cwd, entry }) => fileId(cwd, entry.path)));

            return {
                id: `chat:${chatId}`,
                label: labels.chat(chatId),
                group: 'changes',
                chatId,
                holds: ({ cwd, entry }) => own.has(fileId(cwd, entry.path))
            };
        }),
        { id: 'shared', label: labels.shared, group: 'changes', holds: originIs('shared') },
        { id: 'possible', label: labels.possible, group: 'changes', holds: originIs('possible') },
        { id: 'unknown', label: labels.unknown, group: 'changes', holds: originIs('unknown') },
        // Only a second entry of a path another group already has a row for is left here.
        { id: 'unversioned', label: labels.unversioned, group: 'unversioned', holds: () => true }
    ];
}

/* What the list says of the chats in it, null while none has work in it. */
export interface ChatsSummary {
    files: number;
    chatIds: string[];
    /* Changes no person looked at yet. */
    pending: number;
}

export function summaryOf(items: readonly GitItem[], chats: ChatsByFile): ChatsSummary | null {
    const written = items.filter((item) => chatsOf(chats, item).length > 0);

    if (written.length === 0) {
        return null;
    }

    return {
        files: written.length,
        chatIds: chatIdsIn(written, chats),
        pending: written.reduce((total, item) => total + chatsOf(chats, item).reduce((sum, chat) => sum + chat.pending, 0), 0)
    };
}

/* What the commit box says of the staged files: whose they are, or which of them also hold work of a chat that has no file of its own in the commit. */
export type StagedNote =
    | { kind: 'from'; files: number; chatIds: string[]; possible: boolean }
    | { kind: 'shared'; paths: string[]; chatIds: string[]; also: boolean };

export function stagedNote(items: readonly GitItem[], chats: ChatsByFile): StagedNote | null {
    const staged = items.filter((item) => item.entry.staged !== null && chatsOf(chats, item).length > 0);

    if (staged.length === 0) {
        return null;
    }

    const origins = staged.map((item) => originOf(chats, item));
    const alone = [...new Set(origins.flatMap((origin) => ('chatId' in origin ? [origin.chatId] : [])))];
    // A chat with files of its own in the commit is whose commit it is, so only the others are news.
    const isOther = (chatId: string): boolean => !alone.includes(chatId);
    const shared = staged.filter((item, index) => origins[index]!.kind === 'shared' && chatIdsIn([item], chats).some(isOther));

    if (shared.length > 0) {
        return {
            kind: 'shared',
            paths: shared.map((item) => item.entry.path),
            chatIds: chatIdsIn(shared, chats).filter(isOther),
            also: alone.length > 0
        };
    }

    return { kind: 'from', files: staged.length, chatIds: chatIdsIn(staged, chats), possible: origins.every((origin) => origin.kind === 'possible') };
}
