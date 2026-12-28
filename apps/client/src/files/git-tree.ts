import { FileTree } from '@adecore/ui';
import { formatNumber } from '@adecore/ui/format';
import { isPathBelow, relativeTo } from '@ruimte/contracts';
import type { GitFile, GitStatus } from '@ruimte/contracts';
import i18next from 'i18next';
import type { FileTab } from '@/state/files';
import { compareRows, treeGitStatus, type SortRow } from '@/surface/panels/files-tree';

export interface GitTreeRow {
    path: string;
    kind: 'directory' | 'file';
    isExpanded: boolean;
}

/* The groups of the list, top to bottom: what stops a commit, what git tracks, what it has never seen. */
export type GitGroup = 'conflicts' | 'changes' | 'unversioned';

const GIT_GROUPS: readonly GitGroup[] = ['conflicts', 'changes', 'unversioned'];

type CheckState = 'checked' | 'unchecked' | 'mixed';

/* One changed path of one checkout, with the side git reports for the index and the one for the working tree. */
export interface GitEntry {
    path: string;
    group: GitGroup;
    staged: GitFile | null;
    /* Unstaged, untracked or conflicted. */
    worktree: GitFile | null;
}

/*
 * One row per path. The staged and the unstaged side of a file are one file to a person, so ticking
 * its box moves it in and out of the index without moving the row. A file git has never committed
 * stays among the unversioned ones once it is staged, for the same reason.
 */
export function entriesOf(files: readonly GitFile[]): GitEntry[] {
    const added = new Set(files.filter((file) => file.state === 'staged' && file.status === 'A').map((file) => file.path));
    const entries = new Map<string, GitEntry>();
    for (const file of files) {
        const group: GitGroup = file.state === 'conflicted' ? 'conflicts' : file.state === 'untracked' || added.has(file.path) ? 'unversioned' : 'changes';
        const key = `${group}\u0000${file.path}`;
        const entry = entries.get(key) ?? { path: file.path, group, staged: null, worktree: null };
        if (file.state === 'staged') {
            entry.staged = file;
        } else {
            entry.worktree = file;
        }
        entries.set(key, entry);
    }
    return [...entries.values()];
}

export function checkOf(entry: GitEntry): CheckState {
    return entry.staged === null ? 'unchecked' : entry.worktree === null ? 'checked' : 'mixed';
}

export function checkOfAll(entries: readonly GitEntry[]): CheckState {
    let checked = false;
    let unchecked = false;
    for (const entry of entries) {
        const state = checkOf(entry);
        if (state === 'mixed') {
            return 'mixed';
        }
        checked ||= state === 'checked';
        unchecked ||= state === 'unchecked';
    }
    return checked && unchecked ? 'mixed' : checked ? 'checked' : 'unchecked';
}

/* The paths staging (or unstaging) moves; the rest already stand where it puts them. */
function movingPaths(entries: readonly GitEntry[], staged: boolean): string[] {
    return entries.filter((entry) => (staged ? entry.worktree !== null : entry.staged !== null)).map((entry) => entry.path);
}

/* The side a row opens and is measured by: the working tree while it has changes the index lacks, else the index. */
export function shownFile(entry: GitEntry): GitFile {
    return (entry.worktree ?? entry.staged)!;
}

/* The index side of a row, else its working tree side: what happened to the file since HEAD, and what a delete takes out of the index. */
export function indexFile(entry: GitEntry): GitFile {
    return (entry.staged ?? entry.worktree)!;
}

/* The letter a row carries; a change on top of the index does not rename the file back. */
export function statusOf(entry: GitEntry): string {
    return indexFile(entry).status;
}

/* The colors the whole app gives the same news, which the rows here carry on the letter alone. */
const STATUS_COLORS: Record<string, string> = {
    added: 'var(--status-idle)',
    untracked: 'var(--status-idle)',
    deleted: 'var(--status-error)',
    renamed: 'var(--status-running)',
    modified: 'var(--status-needs-you)',
    ignored: 'var(--text-faint)'
};

function statusColor(status: string): string {
    return STATUS_COLORS[treeGitStatus(status)] ?? 'var(--text-muted)';
}

/* The tree draws inside a shadow root, which a custom property reaches and a utility class does not. */
const ADDED_COLOR = 'var(--color-term-green)';
const DELETED_COLOR = 'var(--color-term-red)';
const MUTED_COLOR = 'var(--text-muted)';
const NEEDS_YOU_COLOR = 'var(--status-needs-you)';

export interface DecorationPart {
    text: string;
    color?: string;
    /* `ahead`, `behind` and `needs-you` draw a mark before the text. */
    kind?: 'count' | 'branch' | 'ahead' | 'behind' | 'needs-you';
    /* What a mark without text is read out as. */
    label?: string;
}

/* A changed file's row after its name: the lines it adds and removes, and its letter when it has one.
   `paired` writes both counts or neither, so the rows of the panel line up; a binary file counts none. */
export function changeParts(added: number, deleted: number, status: string | null, paired = false): DecorationPart[] {
    const parts: DecorationPart[] = [];
    const counted = added > 0 || deleted > 0;
    if (added > 0 || (paired && counted)) {
        parts.push({ text: `+${added}`, color: ADDED_COLOR });
    }
    if (deleted > 0 || (paired && counted)) {
        parts.push({ text: `-${deleted}`, color: DELETED_COLOR });
    }
    if (status !== null) {
        parts.push({ text: status, color: statusColor(status) });
    }
    return parts;
}

/*
 * A repository's row after its file count: a mark when it stopped halfway or holds a conflict, how far
 * it is ahead of and behind its upstream, and its branch. What is zero is left out. Behind is the one
 * that asks for a pull, so it carries the color of attention.
 */
export function repoParts(status: Pick<GitStatus, 'branch' | 'ahead' | 'behind' | 'operation' | 'files'> | null): DecorationPart[] {
    if (status === null) {
        return [];
    }
    const parts: DecorationPart[] = [];
    if (status.operation !== undefined || status.files.some((file) => file.state === 'conflicted')) {
        parts.push({ text: '', color: NEEDS_YOU_COLOR, kind: 'needs-you', label: i18next.t('panels:git.repo.needsYou') });
    }
    if (status.ahead > 0) {
        parts.push({ text: formatNumber(status.ahead), color: MUTED_COLOR, kind: 'ahead', label: i18next.t('panels:git.repo.ahead', { count: status.ahead }) });
    }
    if (status.behind > 0) {
        parts.push({
            text: formatNumber(status.behind),
            color: NEEDS_YOU_COLOR,
            kind: 'behind',
            label: i18next.t('panels:git.repo.behind', { count: status.behind })
        });
    }
    if (status.branch !== null) {
        parts.push({ text: status.branch, color: MUTED_COLOR, kind: 'branch' });
    }
    return parts;
}

/* The counts are the ones of the diff the row opens. */
export function entryParts(entry: GitEntry): DecorationPart[] {
    const file = shownFile(entry);
    return changeParts(file.added, file.deleted, statusOf(entry), true);
}

/* Every entry under a folder of a tree, however deep, which is what a folder's box and menu act on. */
export function entriesUnder<T extends { path: string }>(entries: readonly T[], dir: string): T[] {
    return entries.filter((entry) => entry.path.startsWith(`${dir}/`));
}

// JSON keeps checkout paths out of the directory prefix used to fold descendants.
export function gitTreeScope(checkout: string, group: string): string {
    return JSON.stringify([checkout, group]);
}

/* A group and a repository fold too, under keys no folder key starts with: a folder key opens with
   the scope, whose first element is an absolute path. */
export function groupKey(group: string): string {
    return JSON.stringify(['group', group]);
}

export function repoKey(checkout: string, group: string): string {
    return JSON.stringify(['repo', checkout, group]);
}

function collapseKey(scope: string, dir: string): string {
    return scope === '' ? dir : `${scope}/${dir}`;
}

/*
 * What joins a chain of folders into the name of one row. It reads as the slash the tree puts
 * between them elsewhere, but a path segment cannot hold a real one, and a tree path is never
 * handed to anything outside the list.
 */
export const FOLDER_JOIN = ' ∕ ';

/* What a group and a repository segment start with. It draws nothing, and the tree never holds them
   where a real path segment stands: groups are the top level, repositories the one under it. */
export const SYNTHETIC_PREFIX = '⁠';

/* One folder or file of a checkout's changes, with a chain of folders nothing branches in folded into one. */
interface FlatNode {
    kind: 'folder' | 'file';
    /* The path in the checkout: for a folder the deepest of its chain, for a file the entry's own. */
    path: string;
    /* The path in the tree, relative to the row it stands under. */
    tree: string;
    /* `tree` of the folder it stands in, null at the top. */
    parent: string | null;
}

interface Trie {
    dirs: Map<string, Trie>;
    files: string[];
}

/*
 * The tree's own flattening is one switch for the whole tree, and would fold a group or a
 * repository together with a lone folder under it; this folds the folders of one checkout only.
 * An untracked folder git names whole (`inner/`) is a file of the list.
 */
export function flattenPaths(paths: readonly string[]): FlatNode[] {
    const root: Trie = { dirs: new Map(), files: [] };
    for (const path of paths) {
        const whole = path.endsWith('/');
        const parts = (whole ? path.slice(0, -1) : path).split('/');
        const name = `${parts.pop()!}${whole ? '/' : ''}`;
        let trie = root;
        for (const part of parts) {
            let next = trie.dirs.get(part);
            if (next === undefined) {
                next = { dirs: new Map(), files: [] };
                trie.dirs.set(part, next);
            }
            trie = next;
        }
        trie.files.push(name);
    }
    const nodes: FlatNode[] = [];
    const walk = (trie: Trie, real: string, tree: string | null): void => {
        for (const [name, child] of trie.dirs) {
            let path = real === '' ? name : `${real}/${name}`;
            let label = name;
            let inner = child;
            while (inner.files.length === 0 && inner.dirs.size === 1) {
                const [next, deeper] = [...inner.dirs][0]!;
                path = `${path}/${next}`;
                label = `${label}${FOLDER_JOIN}${next}`;
                inner = deeper;
            }
            const at = tree === null ? label : `${tree}/${label}`;
            nodes.push({ kind: 'folder', path, tree: at, parent: tree });
            walk(inner, path, at);
        }
        for (const name of trie.files) {
            nodes.push({ kind: 'file', path: real === '' ? name : `${real}/${name}`, tree: tree === null ? name : `${tree}/${name}`, parent: tree });
        }
    };
    walk(root, '', null);
    return nodes;
}

export interface GitItem {
    cwd: string;
    entry: GitEntry;
}

interface NodeBase {
    group: GitGroup;
    /* The tree path of the row it stands under, null for a group. */
    parent: string | null;
}

/* What a row of the list stands for. Every row but a file folds, under the key the collapse set names it by. */
export type GitTreeNode =
    | (NodeBase & { kind: 'group'; key: string; chatId?: string; items: GitItem[] })
    | (NodeBase & { kind: 'repo'; cwd: string; label: string; key: string; items: GitItem[] })
    | (NodeBase & { kind: 'folder'; cwd: string; path: string; key: string; items: GitItem[] })
    | (NodeBase & { kind: 'file'; cwd: string; path: string; item: GitItem });

export interface GitTreeLayout {
    paths: string[];
    /* Every row by its path, without the slash the tree puts after a directory. */
    nodes: ReadonlyMap<string, GitTreeNode>;
    /* The tree path of a changed file, by `fileId`. */
    files: ReadonlyMap<string, string>;
    ranks: ReadonlyMap<string, number>;
    /* How many levels from the top are groups and repositories. */
    synthetic: number;
}

interface GitTreeSource {
    path: string;
    label: string;
    entries: readonly GitEntry[];
    /* A repository read without changes, which still has a row to say where it stands. */
    clean?: boolean;
}

/* The repositories of the panel as the tree is built from them. */
export function treeSources(checkouts: readonly { path: string; label: string; status: GitStatus | null }[]): GitTreeSource[] {
    return checkouts.map(({ path, label, status }) => ({
        path,
        label,
        entries: entriesOf(status?.files ?? []),
        clean: status?.repo === true && status.files.length === 0
    }));
}

/* A group at the top of the list, and which files stand in it. A file stands in the first group that takes it. */
export interface GitTreeGroup {
    /* Names the group in the collapse keys, so it stays the same while the group's label changes. */
    id: string;
    label: string;
    /* What its rows count as for the menu: only a group of conflicts holds no box. */
    group: GitGroup;
    /* The chat all of its files came from. */
    chatId?: string;
    holds(item: GitItem): boolean;
}

/* The list by what git says of a file, which is how it stands until a person sorts it by chat. */
export function stateGroups(labelOf: (group: GitGroup) => string): GitTreeGroup[] {
    return GIT_GROUPS.map((group) => ({ id: group, label: labelOf(group), group, holds: (item) => item.entry.group === group }));
}

export function fileId(cwd: string, path: string): string {
    return `${cwd}\u0000${path}`;
}

/* A segment can hold no slash, and two repositories that read the same still need a row each. */
function syntheticSegments(labels: readonly string[]): string[] {
    const taken = new Set<string>();
    return labels.map((label) => {
        let segment = `${SYNTHETIC_PREFIX}${label.replaceAll('/', FOLDER_JOIN)}`;
        while (taken.has(segment)) {
            segment += SYNTHETIC_PREFIX;
        }
        taken.add(segment);
        return segment;
    });
}

/*
 * The whole list as one tree: a row per group, under it a row per repository while the folder holds
 * more than one, and under that the folders and files of that repository's changes. A group and a
 * repository are rows of the tree like a folder, so one selection and one keyboard run through all
 * of it. A row's name is its path segment, which is why a group's segment is its label.
 */
export function buildGitTree(sources: readonly GitTreeSource[], groups: readonly GitTreeGroup[]): GitTreeLayout {
    const named = sources.length > 1;
    const paths: string[] = [];
    const nodes = new Map<string, GitTreeNode>();
    const files = new Map<string, string>();
    const ranks = new Map<string, number>();
    // Named together, since a chat may be called what a repository is and both rank by their segment.
    const segments = syntheticSegments([...sources.map((source) => source.label), ...groups.map((group) => group.label)]);
    const repoSegments = segments.slice(0, sources.length);
    const groupSegments = segments.slice(sources.length);
    repoSegments.forEach((segment, index) => ranks.set(segment, index));
    const placed = new Set<GitItem>();
    const itemsBySource = sources.map((source) => source.entries.map((entry): GitItem => ({ cwd: source.path, entry })));
    groups.forEach(({ id, group, chatId, holds }, rank) => {
        const sections = sources
            .map((source, index) => {
                // A file deleted in the index and new on disk is two entries of one path, and one group has one row for a path.
                const byPath = new Map<string, GitItem>();
                for (const item of itemsBySource[index]!) {
                    if (!placed.has(item) && !byPath.has(item.entry.path) && holds(item)) {
                        byPath.set(item.entry.path, item);
                    }
                }

                return { source, segment: repoSegments[index]!, byPath, items: [...byPath.values()] };
            })
            .filter((section) => section.items.length > 0);
        if (sections.length === 0) {
            return;
        }
        const groupPath = groupSegments[rank]!;
        ranks.set(groupPath, rank);
        const groupItems: GitItem[] = [];
        nodes.set(groupPath, { kind: 'group', group, parent: null, key: groupKey(id), ...(chatId === undefined ? {} : { chatId }), items: groupItems });
        for (const { source, segment, byPath, items } of sections) {
            const cwd = source.path;
            groupItems.push(...items);
            items.forEach((item) => placed.add(item));
            let base = groupPath;
            if (named) {
                base = `${groupPath}/${segment}`;
                nodes.set(base, { kind: 'repo', group, parent: groupPath, cwd, label: source.label, key: repoKey(cwd, id), items });
            }
            const scope = gitTreeScope(cwd, id);
            for (const flat of flattenPaths(items.map((item) => item.entry.path))) {
                const treePath = `${base}/${flat.tree}`;
                const parent = flat.parent === null ? base : `${base}/${flat.parent}`;
                if (flat.kind === 'folder') {
                    const under = items.filter((item) => item.entry.path.startsWith(`${flat.path}/`));
                    nodes.set(treePath, { kind: 'folder', group, parent, cwd, path: flat.path, key: collapseKey(scope, flat.path), items: under });
                    continue;
                }
                paths.push(treePath);
                const item = byPath.get(flat.path)!;
                nodes.set(FileTree.dirPathOf(treePath), { kind: 'file', group: item.entry.group, parent, cwd, path: flat.path, item });
                if (!files.has(fileId(cwd, flat.path))) {
                    files.set(fileId(cwd, flat.path), treePath);
                }
            }
        }
    });
    /* A repository without changes stands among the others under Changes, or under the last group there is. */
    const changes = groups.findIndex((group) => group.id === 'changes');
    const hostIndex = changes >= 0 && nodes.has(groupSegments[changes]!) ? changes : groupSegments.findLastIndex((segment) => nodes.has(segment));
    if (named && hostIndex >= 0) {
        const host = groupSegments[hostIndex]!;
        const { id, group } = groups[hostIndex]!;
        sources.forEach((source, index) => {
            if (source.clean === true) {
                const base = `${host}/${repoSegments[index]!}`;
                nodes.set(base, {
                    kind: 'repo',
                    group,
                    parent: host,
                    cwd: source.path,
                    label: source.label,
                    key: repoKey(source.path, id),
                    items: []
                });
                paths.push(`${base}/`);
            }
        });
    }
    return { paths, nodes, files, ranks, synthetic: named ? 2 : 1 };
}

/* The row a tree path stands for; the tree names a directory with a trailing slash. */
export function nodeOf(layout: GitTreeLayout, rowPath: string): GitTreeNode | undefined {
    return layout.nodes.get(FileTree.dirPathOf(rowPath));
}

/* Groups and repositories in the order they are listed in, and below them the order of the Files panel. */
export function compareGitRows(layout: GitTreeLayout, left: SortRow, right: SortRow): number {
    const depth = Math.min(layout.synthetic, left.segments.length, right.segments.length);
    for (let i = 0; i < depth; i++) {
        const leftSegment = left.segments[i]!;
        const rightSegment = right.segments[i]!;
        if (leftSegment !== rightSegment) {
            return (layout.ranks.get(leftSegment) ?? 0) - (layout.ranks.get(rightSegment) ?? 0);
        }
    }
    return compareRows(left, right);
}

/* The changed files a set of rows stands for, each once: a row that folds is every file under it. */
export function itemsOfNodes(nodes: readonly GitTreeNode[]): GitItem[] {
    const found = new Map<string, GitItem>();
    for (const node of nodes) {
        for (const item of node.kind === 'file' ? [node.item] : node.items) {
            found.set(`${item.entry.group}\u0000${fileId(item.cwd, item.entry.path)}`, item);
        }
    }
    return [...found.values()];
}

/* The items split by checkout, in the order they first show up, since staging is one request per checkout. */
export function byCheckout(items: readonly GitItem[]): [cwd: string, entries: GitEntry[]][] {
    const split = new Map<string, GitEntry[]>();
    for (const item of items) {
        const entries = split.get(item.cwd) ?? [];
        entries.push(item.entry);
        split.set(item.cwd, entries);
    }
    return [...split];
}

/* A box over rows of the list. A conflict has none, so it takes no part in what a box says or does. */
export function checkOfItems(items: readonly GitItem[]): CheckState {
    return checkOfAll(items.filter((item) => item.entry.group !== 'conflicts').map((item) => item.entry));
}

/* What ticking the boxes of a set of rows does, split per checkout: the same as one box over all of them. */
export function toggleItems(items: readonly GitItem[]): { staged: boolean; work: { cwd: string; paths: string[] }[] } {
    const boxed = items.filter((item) => item.entry.group !== 'conflicts');
    const staged = checkOfItems(boxed) !== 'checked';
    const work = byCheckout(boxed)
        .map(([cwd, entries]) => ({ cwd, paths: movingPaths(entries, staged) }))
        .filter((step) => step.paths.length > 0);
    return { staged, work };
}

/* The collapse key of every folder the list draws, over every group at once: what "collapse all" writes and "expand all" clears. */
export function allCollapseKeys(sources: readonly GitTreeSource[], groups: readonly GitTreeGroup[]): string[] {
    return [...buildGitTree(sources, groups).nodes.values()].flatMap((node) => (node.kind === 'folder' ? [node.key] : []));
}

/*
 * The folders under the ones that just folded, however deep, that do not stand folded yet, as tree
 * paths. The tree keeps a folder under a closed one open, so it would open again together with its
 * parent. A group or a repository that folds keeps the folders under it as they were.
 */
export function foldedBranches(layout: GitTreeLayout, before: readonly string[], after: readonly string[]): string[] {
    const had = new Set(before);
    const folded = new Set(after);
    const fresh = new Set(after.filter((key) => !had.has(key)));
    const branches: string[] = [];
    for (const [path, node] of layout.nodes) {
        if (node.kind !== 'folder' || folded.has(node.key)) {
            continue;
        }
        for (
            let parent = node.parent === null ? undefined : layout.nodes.get(node.parent);
            parent?.kind === 'folder';
            parent = parent.parent === null ? undefined : layout.nodes.get(parent.parent)
        ) {
            if (fresh.has(parent.key)) {
                branches.push(path);
                break;
            }
        }
    }
    return branches;
}

/* The changed file a diff tab shows and its checkout, so the list can mark the row a person is reading. */
export function activeDiff(tab: FileTab | undefined): { cwd: string; path: string } | null {
    const root = tab?.view?.cwd;
    if (tab === undefined || root === undefined) {
        return null;
    }
    return isPathBelow(root, tab.path) ? { cwd: root, path: relativeTo(root, tab.path) } : null;
}
