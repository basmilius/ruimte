import { describe, expect, test } from 'bun:test';
import type { GitFile, GitFileState, ProvenanceFileChat } from '@ruimte/contracts';
import { buildGitTree, entriesOf, fileId, type GitItem } from '@/files/git-tree';
import { chatGroups, filesOfChat, stagedNote, summaryOf, type ChatsByFile } from './changed-chats';

const CWD = '/repo';

function file(path: string, state: GitFileState = 'unstaged'): GitFile {
    return { path, state, status: state === 'conflicted' ? 'UU' : 'M', added: 1, deleted: 0, binary: false };
}

function itemsOf(...files: GitFile[]): GitItem[] {
    return entriesOf(files).map((entry) => ({ cwd: CWD, entry }));
}

function chat(chatId: string, extra: Partial<ProvenanceFileChat> = {}): ProvenanceFileChat {
    return { chatId, turnId: 'turn-1', changes: 1, pending: 1, via: 'tool', ...extra };
}

function chatsByFile(entries: Record<string, ProvenanceFileChat[]>): ChatsByFile {
    return new Map(Object.entries(entries).map(([path, chats]) => [fileId(CWD, path), chats]));
}

const CHATS = chatsByFile({
    'import.ts': [chat('import')],
    'columns.ts': [chat('import', { pending: 0 })],
    'lock.json': [chat('import', { via: 'checkpoint' })],
    'invoice.ts': [chat('import'), chat('checkout')],
    'totals.ts': [chat('checkout')],
    'stuck.ts': [chat('checkout')]
});

function pathsOf(items: readonly GitItem[]): string[] {
    return items.map((item) => item.entry.path);
}

describe('the files of one chat', () => {
    test('leave out a file another chat wrote in too, and keep apart what is only a guess', () => {
        const items = itemsOf(file('import.ts'), file('columns.ts'), file('lock.json'), file('invoice.ts'), file('totals.ts'));
        const own = filesOfChat(items, CHATS, 'import');

        expect(pathsOf(own.certain)).toEqual(['import.ts', 'columns.ts']);
        expect(pathsOf(own.possible)).toEqual(['lock.json']);
    });
});

describe('the list by chat', () => {
    test('gives every file one row: conflicts, each chat, then what no single chat is named for', () => {
        const files = [
            file('README.md'),
            file('invoice.ts'),
            file('import.ts'),
            file('totals.ts'),
            file('lock.json'),
            file('stuck.ts', 'conflicted'),
            file('columns.ts')
        ];
        const labels = { conflicts: 'Conflicts', shared: 'Shared', possible: 'Possible', unknown: 'Unknown', unversioned: 'Unversioned', chat: String };
        const layout = buildGitTree([{ path: CWD, label: 'repo', entries: entriesOf(files) }], chatGroups(itemsOf(...files), CHATS, labels));
        const groups = [...layout.nodes].flatMap(([path, node]) => (node.kind === 'group' ? [[path.slice(1), pathsOf(node.items)]] : []));

        expect(groups).toEqual([
            ['Conflicts', ['stuck.ts']],
            ['import', ['import.ts', 'columns.ts']],
            ['checkout', ['totals.ts']],
            ['Shared', ['invoice.ts']],
            ['Possible', ['lock.json']],
            ['Unknown', ['README.md']]
        ]);
    });

    test('a file that is deleted in the index and new on disk keeps a row for both, and a chat named like a repository is no repository', () => {
        const files = [file('a.ts', 'staged'), { ...file('a.ts', 'untracked'), status: '?' }];
        const labels = { conflicts: 'C', shared: 'S', possible: 'P', unknown: 'U', unversioned: 'V', chat: () => 'repo' };
        const chats = chatsByFile({ 'a.ts': [chat('import')] });
        const sources = [
            { path: CWD, label: 'repo', entries: entriesOf(files) },
            { path: '/other', label: 'other', entries: entriesOf([file('b.ts')]) }
        ];
        const layout = buildGitTree(sources, chatGroups(itemsOf(...files), chats, labels));

        expect(new Set(layout.paths).size).toBe(3);
        expect([...layout.nodes.values()].filter((node) => node.kind === 'group').map((node) => node.chatId)).toEqual(['import', undefined, undefined]);
    });
});

describe('what the panel says of the chats', () => {
    test('counts only the files a chat wrote in, and nothing at all without one', () => {
        expect(summaryOf(itemsOf(file('README.md'), file('import.ts'), file('columns.ts')), CHATS)).toEqual({ files: 2, chatIds: ['import'], pending: 1 });
        expect(summaryOf(itemsOf(file('README.md')), CHATS)).toBeNull();
    });

    test('names whose files are staged', () => {
        const items = itemsOf(file('README.md', 'staged'), file('import.ts', 'staged'), file('columns.ts', 'staged'), file('totals.ts'));

        expect(stagedNote(items, CHATS)).toEqual({ kind: 'from', files: 2, chatIds: ['import'], possible: false });
        expect(stagedNote(itemsOf(file('lock.json', 'staged')), CHATS)).toEqual({ kind: 'from', files: 1, chatIds: ['import'], possible: true });
        expect(stagedNote(itemsOf(file('README.md', 'staged'), file('totals.ts')), CHATS)).toBeNull();
    });

    test('warns about a staged file with the work of a chat that has no file of its own in the commit', () => {
        const mixed = itemsOf(file('totals.ts', 'staged'), file('invoice.ts', 'staged'));

        expect(stagedNote(mixed, CHATS)).toEqual({ kind: 'shared', paths: ['invoice.ts'], chatIds: ['import'], also: true });
        expect(stagedNote(itemsOf(file('invoice.ts', 'staged')), CHATS)).toEqual({
            kind: 'shared',
            paths: ['invoice.ts'],
            chatIds: ['import', 'checkout'],
            also: false
        });
        expect(stagedNote([...mixed, ...itemsOf(file('import.ts', 'staged'))], CHATS)?.kind).toBe('from');
    });
});
