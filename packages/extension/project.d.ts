/*
 * What both sides of an extension share: the project API, its events and every type they name. `client.d.ts` and
 * `server.d.ts` hand it on, so an author imports it from `@ruimte/extension/client` or `/server` and never from here.
 */

/**
 * Why a call came back without its answer. `permission-denied`: the manifest does not ask for the permission. `no-project`: no
 * project with a folder is open. `no-canvas`: no canvas is in front. `not-found`: what it names is not there. `outside-project`: a
 * path leaves the project folder. `refused`: the machine or the person said no. `exists`: the name is taken. `conflict`: a file
 * changed while the call ran, or is no longer the version a write named. `limit`: too many calls in a while, or more than one call
 * takes. `timeout`: no answer in time. `unavailable`: this window, the machine or `server/` cannot do it, now or at all, such as a
 * print in a browser. `cancelled`: the call's `signal` stopped it. `failed`: anything else, with its message. A newer Ruimte may add
 * one, so treat a code you do not know as `failed`.
 */
export type ExtensionErrorCode =
    | 'permission-denied'
    | 'no-project'
    | 'no-canvas'
    | 'not-found'
    | 'outside-project'
    | 'exists'
    | 'conflict'
    | 'refused'
    | 'limit'
    | 'timeout'
    | 'unavailable'
    | 'cancelled'
    | 'failed';

/**
 * What a call that can fail answers: its value, or why not. Only a wrong argument or an invalid registration throws. That includes a
 * text or a list longer than its call says it takes, with a message that names the argument and the limit. A person's dismissal
 * answers `null` or `false`. A call with nothing to answer, a `Result<void>`, answers `{ ok: true, value: undefined }` with the key
 * `value` there.
 */
export type Result<Value, Code extends string = ExtensionErrorCode> = { ok: true; value: Value } | { ok: false; error: { code: Code; message: string } };

/**
 * A failure of your own to throw, with the code whoever called reads and words for a person: `throw new ExtensionError('conflict',
 * { t: 'release.exists', values: { tag } })`. Thrown by a method of `defineServer` it reaches the client as that code, with the
 * words in the language of the app as `message`; thrown by the `run` of an action it reaches the person as a toast. {@link unwrap}
 * throws the error of a Result as one of these too, so a call that `server/` was refused keeps its code across to the client.
 */
export class ExtensionError<Code extends string = ExtensionErrorCode> extends Error {
    constructor(code: Code, text: Text);
    readonly code: Code;
    /** As it was given. `message` holds the same words, or the key while nobody looked it up. */
    readonly text: Text;
}

/**
 * The value of a Result, or a throw of its error as an {@link ExtensionError}. For code where a failure ends the work, such
 * as the `run` of an action or a method of `defineServer`.
 */
export function unwrap<Value, Code extends string = ExtensionErrorCode>(result: Result<Value, Code>): Value;

/**
 * Words a person reads: written out, or the key `t` of your `locales/<language>.json`, with `values` for each `{{name}}` in
 * it. Ruimte looks the key up as `t` of `useLocale` does, in English where the language has no word for it, and again once
 * the person picks another language. A key you have in no language reads as itself.
 */
export type Text = string | { t: string; values?: Record<string, string | number> };

/** A value as it crosses to the machine and back. */
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json | undefined };

export interface NodeRef {
    id: string;
}

export interface ViewRef {
    id: string;
}

export interface ProjectRef {
    id: string;
}

/** A launch of the project, by the id `launches.list` answers. */
export interface LaunchRef {
    id: string;
}

/** A routine of the project, by the id `routines.list` answers. */
export interface RoutineRef {
    id: string;
}

/** Something in the project's Output, by the id `artifacts.list` answers. */
export interface ArtifactRef {
    id: string;
}

/** A version of something in Output, by the id `artifacts.list` answers as `latest` and `artifacts.read` as `version`. */
export interface ArtifactVersionRef {
    id: string;
}

/** One turn of a chat, by the id `chats.send` answers and `chat.turnFinished` names. */
export interface TurnRef {
    id: string;
}

/** A plan of a chat, by the id `plans.list` answers. */
export interface PlanRef {
    id: string;
}

/** A database connection of the project, by the id `database.connections` answers. */
export interface DatabaseConnectionRef {
    id: string;
}

/**
 * A project, the same on both sides, so what `useProject()` answers goes to a method of `server/` as it is. `folder` is its full
 * path on the machine, and null for a project with no folder a person sees, such as Chats. Every project `server/` is told of
 * has one, and any call in a project without one answers `no-project`.
 */
export interface ProjectInfo extends ProjectRef {
    name: string;
    folder: string | null;
}

/**
 * What an extension keeps under one name, by keys of its own of at most 256 characters. A value is kept as JSON. On a machine one value
 * is at most 4 MB of it and everything one extension keeps there 32 MB; a `set` past either answers `limit` and keeps what was
 * there. Needs no permission.
 */
export interface KeyStore {
    /** Undefined for a key never written or deleted. */
    get<Value>(key: string): Promise<Result<Value | undefined>>;
    set<Value>(key: string, value: Value): Promise<Result<void>>;
    delete(key: string): Promise<Result<void>>;
    /** Every key that holds a value, in alphabetical order. */
    keys(): Promise<Result<string[]>>;
    /** Calls back after anyone changed this key, also this extension itself, so read it again there. Answers how to stop. */
    watch(key: string, listener: () => void): () => void;
}

/** What a field of the settings keeps: a switch a boolean, a number a number, and any other a string. */
export type SettingValue = boolean | number | string;

/** What an agent may do without asking, from asking for everything to asking for nothing. */
export type AgentMode = 'supervised' | 'auto-accept-edits' | 'auto' | 'full-access';

/**
 * Where an agent is, the same word everywhere it shows. `running` is a turn of its own, from the message that starts it until it
 * ends, while it writes, runs a tool or waits for one. An agent that waits only for others it handed work to, or left a command
 * running, is `idle` with an {@link AgentActivity} that says so. `needsYou` waits on a person, and `stopped` has ended: a chat that is
 * not running, a terminal whose agent or shell is gone. A newer Ruimte may add one, so give a `switch` over it a `default`.
 */
export type AgentStatus = 'idle' | 'running' | 'needsYou' | 'stopped';

/**
 * What an agent works on, as its node shows it: a turn of its own, agents it handed work to, or only commands it left running.
 * Null while it works on nothing, and while it waits on a person. A newer Ruimte may add one: read one you do not know as at work.
 */
export type AgentActivity = 'turn' | 'delegating' | 'background' | null;

export interface AgentInfo {
    /** The CLI it runs on, as `useProviders` names it; null until the chat or the terminal's CLI reported which. */
    provider: string | null;
    account: string | null;
    status: AgentStatus;
    activity: AgentActivity;

    /** It waits on a person, who put that off for a while; `status` stays `needsYou`. */
    snoozed: boolean;

    cwd: string | null;
    branch: string | null;
    worktree: string | null;
}

/** A chat, or a terminal with an agent in it, on a canvas or as a view of its own. */
export interface ProjectAgent extends NodeRef {
    title: string;
    kind: 'chat' | 'terminal';
    /** The CLI it runs on, or null until the chat reported which. */
    provider: string | null;
    status: AgentStatus;
    activity: AgentActivity;
}

/** A sub-agent at work for a chat. `node` is the node of a task the chat gave, `paused` while that task waits for a limit to lift. */
export interface SubagentInfo {
    status: 'running' | 'paused';
    node: NodeRef | null;
}

/** A chat on the machine, as `chats.list` answers it. Its id is the id of its node. */
export interface ChatSummary extends NodeRef {
    provider: string;
    /** What its agent is doing, only for an extension with `agents.status`, as the `agent` of a node. */
    status?: AgentStatus;
    model: string | null;
    cwd: string;
}

/**
 * A node on a canvas. In `server/` it carries no `agent`: `agent.status` tells what an agent does there.
 */
export interface NodeInfo extends NodeRef {
    /** Such as `note`, `chat`, `terminal`, `group` or `extension`; a newer Ruimte may add one. */
    kind: string;
    title: string;
    color: NodeColor | null;
    bounds: { x: number; y: number; width: number; height: number };

    /** The innermost group it stands in. */
    group: NodeRef | null;

    /** A collapsed group hides it. It is on the canvas but not drawn. */
    hidden: boolean;

    /** The canvas it stands on. */
    view: ViewRef;

    /** The other machine it runs on, or null on this one. Always null in `server/`. */
    machine: string | null;

    /** The nodes it has a line with, whichever way the line runs. */
    linkedTo: NodeRef[];

    /**
     * The agent in a chat or a terminal, only for an extension with `agents.status`. Everything else of a node is on screen
     * and needs no permission, wherever a node reaches you: a hook, a slot's context or an event.
     */
    agent?: AgentInfo;

    path?: string;
    url?: string;
    extension?: { id: string; type: string };
}

/** A view of the project, as `views.list`, a hook, a slot's context and an event tell of it. */
export interface ViewInfo extends ViewRef {
    /** Such as `canvas`, `chat`, `drawing`, `file` or `separator`; a newer Ruimte may add one. */
    kind: string;
    /** Empty for a separator, which has none. */
    name: string;
    /** The Lucide name somebody picked for it, as `views.setIcon` takes it, or null while it wears the mark of its kind. */
    icon: string | null;
}

/** An accent of Ruimte, which follows the theme. */
export type NodeColor =
    | 'red'
    | 'orange'
    | 'amber'
    | 'yellow'
    | 'lime'
    | 'green'
    | 'emerald'
    | 'teal'
    | 'cyan'
    | 'sky'
    | 'blue'
    | 'indigo'
    | 'violet'
    | 'purple'
    | 'fuchsia'
    | 'pink'
    | 'rose';

export interface FileEntry {
    /** Relative to the project folder, with `/` between names. */
    path: string;
    name: string;
    kind: 'file' | 'directory' | 'symlink' | 'other';
}

/**
 * What a read answers with `{ version: true }`: the contents, and the version a write names to change only this one. Use the
 * version for your next write and nothing else: it changes with every write, also one that leaves the contents the same, so it
 * does not say whether the contents changed.
 */
export interface VersionedText {
    text: string;
    version: string;
}

export interface VersionedBytes {
    bytes: Uint8Array;
    version: string;
}

export interface WriteOptions {
    /** The version a read answered. The write answers `conflict` once the file is another, or gone, and changes nothing. */
    version?: string;
}

export interface WriteBytesOptions extends WriteOptions {
    /** Swaps a file that is there, whatever its version. */
    replace?: boolean;
}

export interface ListedFiles {
    entries: FileEntry[];
    /** The folder holds more than `entries`. */
    truncated: boolean;
}

/** Which files `files.find` and `files.search` look at: all of them without any of these. */
export interface PickFiles {
    /** The folder of the project to look under; the project folder by default. One of `.git` or `.ruimte` answers `refused`. */
    folder?: string;
    /** Globs, such as `*.md` or `src/**`, of which a path relative to the project folder matches one. At most 50, of 512 characters each. */
    globs?: string[];
    /** Extensions without the dot, such as `ts` or `d.ts`, of which a file ends in one. One with the dot throws. At most 50. */
    extensions?: string[];
}

export interface FindFiles extends PickFiles {
    /** 1000 by default and 5000 at most. */
    limit?: number;
}

export interface FoundFiles {
    /** Relative to the project folder, with `/` between names. */
    paths: string[];
    /** More files matched than `limit`, or the project is larger than Ruimte walks. */
    truncated: boolean;
}

/** What `files.search` takes beside the text: which files, and how the text matches. */
export interface SearchFiles extends PickFiles {
    /** Reads the text as a regular expression. One that is not valid answers `refused`. */
    regex?: boolean;
    caseSensitive?: boolean;
    wholeWord?: boolean;
    /** Matches, not files: 200 by default and at most. */
    limit?: number;
}

/** A line that matches. Lines and columns count from 1. */
export interface TextMatch {
    /** Relative to the project folder, with `/` between names. */
    path: string;
    line: number;
    column: number;
    length: number;
    /** The line, cut off when it is very long. */
    text: string;
}

export interface FoundText {
    matches: TextMatch[];
    /** `limit` stopped the search, or the project is larger than Ruimte walks, so a line may match that is not here. */
    truncated: boolean;
}

export interface FileChange {
    /** What changed under the path a watch follows, relative to the project folder; null when the machine could not name it all. */
    paths: string[] | null;
}

/**
 * The files of the project. Looking needs `files.read` and changing needs `files.write`. Only the project folder, so a path outside
 * it answers `outside-project`, also through a symlink that leads out. Every call answers `refused` for a path in a `.git` or
 * `.ruimte` folder at any depth, also through a symlink that leads there. A write makes a file that is not there with its folders. One read or write of
 * bytes carries at most 32 MiB, one of text 2 MiB, past which it answers `limit`.
 */
export interface ProjectFiles {
    readText(path: string): Promise<Result<string>>;
    readText(path: string, options: { version: true }): Promise<Result<VersionedText>>;
    /** Every byte of a file, read the same way on a machine elsewhere. A file that changes while it is read answers `conflict`. */
    readBytes(path: string): Promise<Result<Uint8Array>>;
    readBytes(path: string, options: { version: true }): Promise<Result<VersionedBytes>>;
    /** Makes the file or writes over the one there. Answers the version it wrote, for the next write. */
    write(path: string, text: string, options?: WriteOptions): Promise<Result<string>>;
    /**
     * Makes a new file of `bytes` and answers the version it wrote. A file that is there answers `exists`, unless `replace`
     * swaps it whole or `version` names the one it swaps; one that changed while the bytes were on their way answers
     * `conflict` and stays as it was. Only a whole file takes the name. In `client/` two writes of a window go at once and
     * the rest wait their turn, so a batch may start them all together.
     */
    writeBytes(path: string, bytes: Uint8Array, options?: WriteBytesOptions): Promise<Result<string>>;
    /** What is in one folder, folders first and then by name, without what git ignores. `.` is the project folder. 2000 entries at most. */
    list(folder: string): Promise<Result<ListedFiles>>;
    /** The files of the project a person keeps: what git does not ignore, or outside a repository what a walk finds. */
    find(options?: FindFiles): Promise<Result<FoundFiles>>;
    /** Needs `files.read`. The lines that hold `text`, in the files `find` lists. Case does not count unless `caseSensitive` says so. */
    search(text: string, options?: SearchFiles): Promise<Result<FoundText>>;
    /** Needs `files.write`. Makes a folder, with the ones above it. A name that is taken answers `exists`. */
    createFolder(path: string): Promise<Result<void>>;
    /**
     * Needs `files.write`. Moves a file or folder to another path in the project, making the folders above it. A name that is taken
     * answers `exists` and nothing is replaced. A folder with a `.git` or `.ruimte` anywhere in it answers `refused`. It changes no
     * import: a language server's edits are for a rename a person makes.
     */
    rename(path: string, to: string): Promise<Result<void>>;
    /**
     * Needs `files.write`. Moves a file or folder to the trash of the machine, and answers `refused` where it has none and for a
     * folder with a `.git` or `.ruimte` anywhere in it. In `client/`
     * Ruimte asks the person first, and answers false when they keep it. `server/` asks nobody and answers true.
     */
    remove(path: string): Promise<Result<boolean>>;
    /**
     * Calls back when the file or anything under the folder changes, with what changed. Answers how to stop once the
     * machine follows it, or why it does not. A file is followed through its folder, so a save that replaces it is heard.
     * In `client/` it ends once the window goes to another project, so watch again on `project.opened`.
     */
    watch(path: string, listener: (change: FileChange) => void): Promise<Result<() => void>>;
}

/**
 * What changed in one file. A file with changes in the index and more on disk stands in the list twice, `staged` and `unstaged`, so
 * `path` with `state` names one entry. An untracked folder that is a repository of its own is one entry with the path of that folder,
 * which `diff` refuses; `repositories` names it, to read its own status.
 */
export interface GitFileStatus {
    /** Relative to the project folder, as every path of git. It starts with `../` for a file of the repository above that folder. */
    path: string;
    state: 'staged' | 'unstaged' | 'untracked' | 'conflicted';
    /** The porcelain letter, such as `M`, `A`, `D` or `?`. */
    status: string;
    added: number;
    deleted: number;
    binary: boolean;
}

export interface GitStatus {
    /** False outside a repository, with everything below empty. */
    repository: boolean;
    /**
     * Where the root of the repository is, relative to the project folder: `.` for that folder itself, `packages/lib` for one in it
     * and `..` when the project is a folder of a larger repository. Null outside a repository.
     */
    root: string | null;
    branch: string | null;
    upstream: string | null;
    ahead: number;
    behind: number;
    files: GitFileStatus[];
    /** More files changed than `files` holds. */
    truncated: boolean;
    /**
     * Whether `git.changed` tells when this status changes. False for a repository of more than 25,000 tracked files, for five minutes
     * after a status took over a second, for a repository other than the one the project folder is in, and outside a repository. Read
     * the status again yourself then, such as when a panel opens and after `chat.turnFinished`. It can change, so look at each answer.
     */
    live: boolean;
}

/** A repository of the project. */
export interface GitRepository {
    /** The folder of the project that names it as `repository` in every other call; `.` for the one the project folder is in. */
    folder: string;
    /** What the Git panel calls it. */
    name: string;
    /** As `status` answers it. */
    root: string;
    /** The branch it has out, or null for none. */
    branch: string | null;
}

export interface GitRepositories {
    repositories: GitRepository[];
    /** The project holds more than `repositories`. */
    truncated: boolean;
}

export interface GitFileDiff {
    path: string;
    /** The unified diff, empty for a binary file, one too large and one whose contents `files` does not reach. */
    diff: string;
    added: number;
    deleted: number;
    binary: boolean;
    kind: 'add' | 'update' | 'delete' | null;
}

/** A branch or a tag on a commit, named as `refs` and `tags` name it. */
export interface GitCommitRef {
    name: string;
    kind: 'local' | 'remote' | 'tag';
}

export interface GitCommit {
    hash: string;
    shortHash: string;
    subject: string;
    /** What the message says below its subject, empty for a message of one line. */
    body: string;
    author: string;
    /** Epoch milliseconds of the author date. */
    at: number;
    refs: GitCommitRef[];
}

export interface GitTag {
    name: string;
    /** The commit it names, also for an annotated tag. */
    commit: string;
    /** What an annotated tag says, or null for a tag that is only a name. */
    message: string | null;
    /** Epoch milliseconds of the tag, or of its commit for a tag that is only a name. */
    at: number;
}

export interface GitTags {
    tags: GitTag[];
    /** The repository has more than `tags`. */
    truncated: boolean;
}

export interface GitRef {
    /** Such as `main`, or `origin/main` for a branch of a remote. */
    name: string;
    kind: 'local' | 'remote';
    /** The checkout is on it. */
    current: boolean;
    /** The branch the repository starts others from, such as `main`. */
    default: boolean;
    /** The commit it is at, or null when git named none. */
    commit: string | null;
    /** Epoch milliseconds of that commit. */
    at: number;
    /** Another worktree is on it, so this checkout cannot be. */
    inWorktree: boolean;
}

export interface GitRefs {
    refs: GitRef[];
    /** The repository has more branches than `refs`. */
    truncated: boolean;
}

export interface GitBlob {
    /** The commit it was read from, in full. */
    commit: string;
    path: string;
    /** The text of the file, or where it points for a symlink. */
    text: string;
    symlink: boolean;
}

/** Commits, the newest first. */
export interface GitLog {
    commits: GitCommit[];
    /** There are more than `limit`. */
    truncated: boolean;
}

export interface GitComparison {
    /** The commits both names were at when it was read, so a branch that moves meanwhile changes nothing in the answer. */
    from: string;
    to: string;
    /** The commit `files` starts from: the common ancestor, or `from` when the tips are compared. */
    base: string;
    files: GitFileDiff[];
    /** More files differ than `files` holds. */
    truncated: boolean;
    /** The commits only one of the two has. */
    onlyInFrom: GitLog;
    onlyInTo: GitLog;
}

/**
 * The repositories of the project. Looking needs `git.read`, and `stage`, `unstage`, `commit`, `createBranch` and `fetch` need
 * `git.write`. `repository` is a folder in the project, the project folder by default, and names the repository it is in. Every
 * path a call takes and answers is relative to the project folder, as in `files`, whatever repository it is of. A path that is not
 * in that repository answers `refused`.
 *
 * The contents of a file stay within what `files` reaches. `diff`, `blob`, `stage`, `unstage` and `commit` answer `outside-project`
 * for a path outside the project folder and `refused` for one in `.git` or in a `.ruimte` at any depth, also through a symlink that
 * leads there. A folder leaves its `.ruimte` out. `status`, `log`, `compare` and `worktrees.diff` do name such a file, as `../` for one
 * of the repository above the project, with its counts and an empty `diff`. A commit without `paths` holds whatever is staged. Nothing here
 * pushes, moves the checkout to another branch, brings branches together or throws work away: a person or an agent may be at work
 * there.
 */
export interface ProjectGit {
    status(options?: { repository?: string }): Promise<Result<GitStatus>>;
    /**
     * The repositories of the project, as the Git panel lists them: the one the project folder is in first, then its submodules and
     * those one folder down. 24 at most, and none in a project without git.
     */
    repositories(): Promise<Result<GitRepositories>>;
    /**
     * What changed in one file of the working tree, or in the index with `staged`. A new file git does not ignore reads as all
     * added; one it ignores, or one of a repository inside this one, answers `refused`.
     */
    diff(path: string, options?: { repository?: string; staged?: boolean }): Promise<Result<GitFileDiff>>;
    /**
     * The commits of the checkout, the newest first. `path` keeps those that changed one file, or something under one folder, by the
     * name it has now. `limit` is 30 by default and 1000 at most.
     */
    log(options?: { repository?: string; path?: string; limit?: number }): Promise<Result<GitLog>>;
    /** The branches, the newest first: the local ones, then those of remotes as they were last fetched. 200 at most. */
    refs(options?: { repository?: string }): Promise<Result<GitRefs>>;
    /** The tags, the newest first, as they were last fetched. 200 at most. */
    tags(options?: { repository?: string }): Promise<Result<GitTags>>;
    /**
     * A text file as a commit holds it, whatever is on disk now. `at` is a branch, a tag or a commit, `HEAD` by default. A path the
     * commit does not have answers `not-found`, a file over 512 KiB `limit`, and a folder, a submodule or a file that is no text
     * `refused`.
     */
    blob(path: string, options?: { repository?: string; at?: string }): Promise<Result<GitBlob>>;
    /**
     * What differs between two branches, tags or commits, read without touching the checkout. By default what `to` adds since the
     * two parted; `tips` holds the one against the other. `path` narrows the files and the commits to one file or folder. `limit` is
     * how many commits of each side, 30 by default and 1000 at most.
     */
    compare(from: string, to: string, options?: { repository?: string; tips?: boolean; path?: string; limit?: number }): Promise<Result<GitComparison>>;
    /** Needs `git.write`. Puts the changes of these files in the index, a file that is gone too. 1000 paths at most. */
    stage(paths: string[], options?: { repository?: string }): Promise<Result<void>>;
    /** Needs `git.write`. Takes the changes of these files out of the index. The files stay as they are. 1000 paths at most. */
    unstage(paths: string[], options?: { repository?: string }): Promise<Result<void>>;
    /**
     * Needs `git.write`. Commits what is staged, whoever staged it, and answers the new commit. With `paths`, 1000 at most, it commits
     * exactly those files as they are on disk, a new or a deleted one too, and everything else that is staged stays staged and out of
     * the commit; while a merge waits to be finished git cannot, and it answers `refused`. It is the commit of the Git panel: the hooks
     * of the repository run, it is signed when git is set up to, and a hook that refuses answers `refused` with what it said. `signal`
     * ends it and its hooks.
     */
    commit(message: string, options?: { repository?: string; paths?: string[]; signal?: AbortSignal }): Promise<Result<{ hash: string }>>;
    /**
     * Needs `git.write`. Makes a branch at `from`, or at the commit the checkout is on, and answers that commit. The checkout stays
     * on its own branch. A name that is taken answers `exists`.
     */
    createBranch(name: string, options?: { repository?: string; from?: string }): Promise<Result<{ commit: string }>>;
    /**
     * Needs `git.write`. Fetches from the remote of the checkout and drops the remote branches that are gone there. Changes no file
     * and no local branch.
     */
    fetch(options?: { repository?: string; signal?: AbortSignal }): Promise<Result<void>>;
}

/** A worktree by its branch. What `worktrees.list` and `worktrees.create` answer is one too. */
export interface WorktreeRef {
    branch: string;
    /** A folder in the project that names the repository, as in `git`. Without it every repository of the project is looked in. */
    repository?: string;
}

export interface WorktreeInfo extends WorktreeRef {
    /** The `folder` of its repository in `git.repositories`, `.` for the one the project folder is in. */
    repository: string;
    /** Its folder on the machine, mostly outside the project folder, where `files` does not reach; null when the folder is gone. */
    absolutePath: string | null;
    /** The chats and terminals that work in it. */
    nodes: NodeRef[];
    /** The branch it was made from, or null for one made outside Ruimte. */
    from: string | null;
    /** Files changed and not committed, new files, and commits its branch has over `from`. */
    changed: number;
    untracked: number;
    ahead: number;
}

export interface ListedWorktrees {
    worktrees: WorktreeInfo[];
    /** The project holds more repositories than Ruimte looks in, 24, so worktrees of the others are missing. */
    truncated: boolean;
}

export interface MadeWorktree extends WorktreeRef {
    /** The `folder` of its repository in `git.repositories`. */
    repository: string;
    /** Its folder on the machine, mostly outside the project folder, where `files` does not reach. */
    absolutePath: string;
    /** False for a branch that had a worktree already. */
    created: boolean;
}

export interface WorktreeDiff {
    branch: string;
    from: string | null;
    /** Each with the path the same file has in the project. */
    files: Omit<GitFileDiff, 'kind'>[];
    /** More files changed than `files` holds. */
    truncated: boolean;
}

/**
 * The git worktrees of the project, where agents work beside one another. `list` and `diff` need `worktrees.read`, `create` needs
 * `worktrees.write`. Merging and removing one is for the person.
 */
export interface ProjectWorktrees {
    /** Those of the repositories of the project, 24 of them at most. Answers `refused` when it has none. */
    list(): Promise<Result<ListedWorktrees>>;
    /**
     * What a worktree changed since the branch it was made from, with what is not committed and new files. A branch that is a
     * worktree in several repositories answers `refused` without a `repository`.
     */
    diff(worktree: WorktreeRef): Promise<Result<WorktreeDiff>>;
    /**
     * Makes a worktree of `repository`, a folder in the project and the project folder by default. A new branch starts at `base`, or at
     * the commit the checkout is on. For a branch that has a worktree it answers that one, with `created` false.
     */
    create(branch: string, options?: { base?: string; repository?: string }): Promise<Result<MadeWorktree>>;
}

/** A chat's thread as `chats.read` answers it. */
export interface ChatThread {
    /** As an agent reads it. With `since`, only the items that came or changed after it. */
    text: string;
    /**
     * The newest change in the chat the answer holds, to hand over as `since` next time. 0 when the machine heard nothing of the
     * chat since it started.
     */
    seq: number;
    /** The whole thread: asked without `since`, or with one from before what the machine keeps, such as from before it restarted. */
    whole: boolean;
}

/**
 * What a chat runs on and whether something waits in it. `waitsOn` says that the agent asked a question or wants an approval,
 * never what it asked: answering is the person's. `mode` is its permission mode, `queued` the messages that wait for its turn to
 * end, `background` the commands it left running.
 */
export interface ChatState extends NodeRef {
    title: string;
    provider: string;
    model: string;
    mode: AgentMode;
    working: boolean;
    queued: number;
    waitsOn: 'approval' | 'question' | null;
    subagents: number;
    background: number;
}

/** A message of a chat that holds what `chats.search` looked for. `start` and `length` say where in `snippet`. */
export interface ChatMatch {
    chat: NodeRef;
    title: string;
    /** The id of the item in the thread, as `chat.event` names it. */
    item: string;
    author: 'person' | 'agent';
    snippet: string;
    start: number;
    length: number;
    /** Epoch milliseconds. */
    at: number;
}

export interface FoundMessages {
    matches: ChatMatch[];
    /** There were more than `limit`, or more than 20 in one chat. */
    truncated: boolean;
    /** The chats that could not be read, so what they hold is missing here. */
    unread: NodeRef[];
}

/**
 * What the files of a chat's folder became during a turn, against how they were when it started. A path counts from the project
 * folder, and a file of a worktree has the path it has in the project. A file outside the project folder starts with `../`. `diff`
 * is empty for a binary or very large file, and for one whose contents `files` does not reach.
 */
export interface TurnDiff {
    files: { path: string; change: 'added' | 'changed' | 'deleted'; added: number; deleted: number; diff: string }[];
    truncated: boolean;
}

/**
 * The chats of the project, on a canvas or as views of their own. `list`, `read`, `inspect`, `search` and `turnDiff` need
 * `chats.read`, `send` needs `chats.send`, and the rest `chats.control`. None of them changes what a chat may do without asking,
 * answers its approvals or questions, or cuts into its turn, except that `stop` ends a turn of a chat this extension started.
 */
export interface ProjectChats {
    /** Every chat of the project. */
    list(): Promise<Result<ChatSummary[]>>;
    /**
     * The thread as text, as an agent reads it. With `since`, the `seq` of an earlier answer or of a `chat.event`, only what changed
     * after it.
     */
    read(chat: NodeRef, options?: { since?: number }): Promise<Result<ChatThread>>;
    /**
     * Wakes the chat, and answers the turn the message starts, which `chat.turnFinished` names once it ends. `queued` says that it
     * waits for the turn before it. From `server/` at most 20 messages per chat per hour, past which it answers `limit`. A text whose
     * first word is a command of the chat, such as `/clear`, answers `refused`: use `compact` for that one, and leave the others to
     * the person. A first word with a second `/` in it is a path and goes through.
     */
    send(chat: NodeRef, text: string): Promise<Result<{ turn: TurnRef; queued: boolean }>>;
    inspect(chat: NodeRef): Promise<Result<ChatState>>;
    /**
     * The messages of the person and the agents that hold `query`, at most 256 characters, over every chat of the project. At most
     * `limit`, which is 200 without one and 500 at most.
     */
    search(query: string, options?: { limit?: number }): Promise<Result<FoundMessages>>;
    /** What a turn changed. Null for a turn without a record of that, such as one outside a git repository. */
    turnDiff(chat: NodeRef, turn: TurnRef): Promise<Result<TurnDiff | null>>;
    /**
     * Ends the turn of a chat this extension started with `agents.start`, and answers `refused` for any other. False when the chat
     * was in no turn. What waits in its queue goes on after it.
     */
    stop(chat: NodeRef): Promise<Result<boolean>>;
    /**
     * Takes back a message that still waits for the turn before it, by the turn `send` answered. False once that turn started.
     * Answers `refused` for a message this extension did not send, or sent before the machine last started.
     */
    unqueue(chat: NodeRef, turn: TurnRef): Promise<Result<boolean>>;
    /**
     * The model and the reasoning effort of its next turns, both as the chat's CLI names them. A line in the chat tells the person
     * that your extension changed them. Answers `refused` while the chat works.
     */
    configure(chat: NodeRef, settings: { model?: string; effort?: string }): Promise<Result<void>>;
    /**
     * Has the agent sum up its conversation to make room, as `/compact` does. Answers `refused` while the chat works, and counts as
     * a message of `send`.
     */
    compact(chat: NodeRef): Promise<Result<void>>;
    /**
     * A copy of the chat beside it that goes on from its last finished turn, or from the turn in `after`, in the same folder and
     * under the same mode. Nothing of the original changes, so a chat may be copied while it works, where its CLI can do that, as
     * Codex can; elsewhere it answers `refused` then. The copy is the person's: `stop` answers `refused` for it.
     */
    fork(chat: NodeRef, options?: { after?: TurnRef; title?: string }): Promise<Result<NodeRef>>;
    /**
     * Has a fork write what it did since it left `original`, which hears it with its next message. Answers `refused` for a chat that
     * is no fork and while it works, and counts as a message of `send`.
     */
    summarize(fork: NodeRef): Promise<Result<{ turn: TurnRef; original: NodeRef }>>;
}

/** A plan an agent keeps in its chat, with how far it is: `done` of the `total` steps have an outcome. */
export interface PlanSummary extends PlanRef {
    title: string;
    kind: 'steps' | 'test';
    done: number;
    total: number;
    /** Epoch milliseconds. */
    createdAt: number;
}

/** Where a step of a plan is. A newer Ruimte may add one. */
export type PlanStepState = 'open' | 'active' | 'done' | 'failed' | 'skipped' | 'blocked' | 'warning' | 'info';

/** A step, a section around steps or a text between them. */
export interface PlanItem {
    id: string;
    type: 'step' | 'section' | 'text';
    title: string;
    description: string | null;
    /** Null for a section and a text. A step with steps under it has the state those make. */
    state: PlanStepState | null;
    note: string | null;
    items: PlanItem[];
}

export interface PlanInfo extends PlanSummary {
    summary: string | null;
    /** The line about its progress the agent wrote under the title. */
    status: string | null;
    items: PlanItem[];
}

/** The plans of the project's chats, which only their agent and the person write. Needs `chats.read`. */
export interface ProjectPlans {
    /** The plans of a chat, oldest first. */
    list(chat: NodeRef): Promise<Result<PlanSummary[]>>;
    /** One plan whole: the newest without `plan`, or null when the chat has none. */
    read(chat: NodeRef, options?: { plan?: PlanRef }): Promise<Result<PlanInfo | null>>;
}

/** What `agents.run`, and `agents.stream` of `client/`, take beside the prompt. */
export interface AgentRunOptions {
    /** Texts that go under the prompt, such as the contents of a file or what `context.read` answered. */
    context?: string[];
    /** A CLI by its id, as `providers.list` answers it; the person's default without one. */
    provider?: string;
    signal?: AbortSignal;
}

/** The worktree `agents.start` puts a chat in. */
export interface AgentWorktree {
    /** One of its own, named after the `title`, without this. A branch that has a worktree is used as it is, also one an agent works in; one made outside Ruimte answers `refused`. */
    branch?: string;
    /** Where a new branch starts: a branch, a tag or a commit. The commit the checkout is on without one. */
    base?: string;
    /**
     * A folder in the project that names the repository, as in `git`. Without one it is the repository of the project folder, and in
     * a project of several repositories a folder with a worktree of each, all on the same branch. Then `base` needs a `repository`.
     */
    repository?: string;
}

/** The worktree a chat got, which `worktrees.diff` takes. Without a `repository` it holds a worktree of each one in the project. */
export interface StartedWorktree extends WorktreeRef {
    /** Its folder on the machine, mostly outside the project folder, where `files` does not reach. */
    absolutePath: string;
    /** False for a branch that had a worktree already. */
    created: boolean;
}

/** The chat `agents.start` started. */
export interface StartedAgent extends NodeRef {
    /** Null for a start without `worktree`. */
    worktree: StartedWorktree | null;
}

/** What a chat starts with, wherever it goes. */
export interface AgentSettings {
    prompt?: string;
    /** A CLI by its id, as `providers.list` answers it; the first one installed without it. */
    provider?: string;
    /** As that CLI names it, in `providers.list`; the person's last pick without one. One it does not know answers `not-found`. */
    model?: string;
    /** The reasoning effort, as `chats.configure` takes it. One the model does not have answers `not-found`. */
    effort?: string;
    /** At most 200 characters. */
    title?: string;
    mode?: AgentMode;
}

/** A chat of the project itself: on a canvas, or a view of its own. */
export interface AgentOnCanvas {
    /**
     * The canvas it goes on; `no-canvas` for a view that is not there or is no canvas. Without one and without `beside`, `client/`
     * takes the canvas in front, and `server/` makes a view of its own, as `client/` does with no canvas in front.
     */
    view?: ViewRef;
    /** Right of this node, on its canvas; `not-found` for a node on no canvas, or on another one than `view`. */
    beside?: NodeRef;
    /** Needs `worktrees.write` too. `true` is a worktree on a new branch of its own. */
    worktree?: true | AgentWorktree;
    folder?: never;
    hidden?: false;
}

/** A chat in another project, as a view there. */
export interface AgentElsewhere {
    /** The folder of a project this machine knows, which it works in; `not-found` for any other folder. */
    folder: string;
    view?: never;
    beside?: never;
    worktree?: never;
    hidden?: false;
}

/** A chat `client/` draws itself with `Chat`. */
export interface AgentDrawn {
    /** Keeps it out of the sidebar, except under "Needs you" while it waits on the person. */
    hidden: true;
    /** Needs `worktrees.write` too, as for a chat on a canvas. */
    worktree?: true | AgentWorktree;
    view?: never;
    beside?: never;
    folder?: never;
}

/** What `agents.start` takes. A chat goes to one place, so options of two of them together are a wrong argument. */
export type AgentStartOptions = AgentSettings & (AgentOnCanvas | AgentElsewhere | AgentDrawn);

export interface ProjectAgents {
    /**
     * Needs `agents.status`. Every agent of the project as it is now: each chat, and each terminal with an agent in it. `agent.status`
     * tells what changes after that, so a listener that starts reads this first. A terminal that runs only a shell is not in it.
     */
    list(): Promise<Result<ProjectAgent[]>>;
    /**
     * Needs `agents.run`. One hidden prompt on a CLI of the person, in the project folder, with the answer whole. Once `signal`
     * aborts, the CLI stops and the call answers `cancelled`; after 3 minutes it stops by itself and answers `timeout`. Nobody is there
     * to approve anything, so the CLI refuses what it would ask for. The agent reads the project, and Claude Code also does what the
     * person's own settings of it allow without asking. For work on files, use `start`.
     */
    run(prompt: string, options?: AgentRunOptions): Promise<Result<{ text: string }>>;
    /**
     * Needs `agents.start`. A chat a person sees and can stop: on a canvas, or a view of its own in the sidebar. It starts in
     * `mode`, and the person changes it from there. Without one it is the mode the person picked for new chats, on
     * both sides and also with no window open. The machine keeps the newest pick of the person's clients, and until one ever connected
     * it is the CLI's own default.
     *
     * With `worktree` it works in a git worktree, like an agent a person's agent starts in one: the folders the person added to the
     * project come along, and so do the launches that run before such a chat. A start that fails takes the worktree it made away
     * again. It stays when something in it changed by then, or when the chat itself could not be taken away. Once the chat started,
     * removing the worktree is for the person.
     */
    start(options?: AgentStartOptions): Promise<Result<StartedAgent>>;
}

export interface LaunchSummary extends LaunchRef {
    name: string;
    /** A newer Ruimte may add one, here and to `state`. */
    kind: 'service' | 'task' | 'group';
    /** Null when it has not run since the machine started, and for a group. */
    state: 'starting' | 'running' | 'stopping' | 'exited' | null;
    exitCode: number | null;
    /** Whether a person approved it on this machine; only then does it start. */
    approved: boolean;
    port: number | null;
    url: string | null;
    /** The launches a group starts. */
    members: LaunchRef[];
    /** What a person calls the launch source of an extension that lists it; null for a launch of the project's own files. */
    source: string | null;
}

/** What a launch that is no group runs. */
export interface LaunchCommand {
    /** What a shell runs. */
    command: string;
    /** A folder of the project or of one of its worktrees; the project folder without one. */
    cwd?: string;
}

/**
 * A launch `launches.create` adds. A `service` runs until somebody stops it, a `task` ends by itself, a `group` starts others. A
 * name is at most 200 characters; a command and an address have no limit of their own.
 */
export type NewLaunch =
    /** `url` is its address, whose port tells when it is up. */
    | ({ kind: 'service'; name: string; url?: string; env?: Record<string, string> } & LaunchCommand)
    | ({ kind: 'task'; name: string; env?: Record<string, string> } & LaunchCommand)
    /** `members` are the launches it starts, in order. */
    | { kind: 'group'; name: string; members: LaunchRef[] };

/** What `launches.edit` changes; what it leaves out stays, and so does the kind. A field another kind has answers `refused`. */
export interface LaunchPatch extends Partial<LaunchCommand> {
    /** At most 200 characters. */
    name?: string;
    /** Of a `service`. */
    url?: string;
    /** Of a `service` or a `task`. Null removes a variable, and one that holds a secret of the person answers `refused`. */
    env?: Record<string, string | null>;
    /** Of a `group`, whole. */
    members?: LaunchRef[];
}

export interface RoutineSummary extends RoutineRef {
    title: string;
    /** A newer Ruimte may add one, here and to the `state` of a run. */
    kind: 'agent' | 'command' | 'launch';
    approved: boolean;
    paused: boolean;
    /** Epoch milliseconds of its next run, or null when none is due. */
    next: number | null;
    lastRun: { state: 'skipped' | 'starting' | 'running' | 'needsYou' | 'limit' | 'done' | 'failed'; at: number } | null;
}

/**
 * When a routine runs, on the clock of the machine. `time`, `from` and `to` are `HH:MM`, `date` is `YYYY-MM-DD`, and `days` counts
 * from 1 for Monday to 7 for Sunday. `every` is in minutes, a multiple of 15 up to 720. A `cron` expression has five fields and runs
 * at most every 15 minutes.
 */
export type RoutineSchedule =
    | { kind: 'once'; date: string; time: string }
    | { kind: 'weekly'; days: number[]; time: string }
    | { kind: 'interval'; days: number[]; every: number; from: string; to: string }
    | { kind: 'cron'; expression: string };

/** What every run of an `agent` routine does. */
export interface RoutineAgent {
    /** What the agent of every run is asked, at most 20,000 characters. */
    prompt: string;
    /** A CLI by its id, as `providers.list` answers it. */
    provider: string;
    /** The default of the CLI without one. */
    model?: string;
    /** `supervised` without one. */
    mode?: AgentMode;
    /** `new`, the default, starts every run in a chat of its own; `continue` sends every run to one chat, word for word as the person approved it. */
    perRun?: 'new' | 'continue';
}

/** What every run of a `command` routine does. */
export interface RoutineCommand {
    /** What a shell runs, at most 20,000 characters. */
    command: string;
    /** A folder of the project; the project folder without one. */
    cwd?: string;
}

/** What every run of a `launch` routine does. */
export interface RoutineLaunch {
    /** It starts only while a person approved that launch too. */
    launch: LaunchRef;
}

/** A routine `routines.create` adds. A project has at most 50. */
export type NewRoutine = {
    /** At most 120 characters. */
    title: string;
    schedule: RoutineSchedule;
    /** The key in Output that every run adds a version to; made from the title without one. */
    key?: string;
} & (({ kind: 'agent' } & RoutineAgent) | ({ kind: 'command' } & RoutineCommand) | ({ kind: 'launch' } & RoutineLaunch));

/** What `routines.edit` changes; what it leaves out stays, and so does the kind. A field another kind has answers `refused`. */
export interface RoutinePatch extends Partial<RoutineAgent>, Partial<RoutineCommand>, Partial<RoutineLaunch> {
    title?: string;
    schedule?: RoutineSchedule;
    key?: string;
}

export interface ArtifactFileInfo {
    name: string;
    mime: string;
    size: number;
}

/** A version of something in Output, counted from 1. */
export interface ArtifactVersion extends ArtifactVersionRef {
    number: number;
}

export interface ArtifactInfo extends ArtifactRef {
    title: string;
    kind: string;
    key: string | null;
    /** Epoch milliseconds. */
    createdAt: number;
}

export interface ArtifactSummary extends ArtifactInfo {
    latest: ArtifactVersion & { createdAt: number; files: ArtifactFileInfo[] };
    /** How many there are. */
    versions: number;
}

export interface BrowserState {
    node: NodeRef;
    /** Whether anyone has the page open; with nobody, `page` is null. */
    open: boolean;
    page: { url: string; title: string; loading: boolean; canGoBack: boolean; canGoForward: boolean } | null;
    error: string | null;
}

export interface DeviceInfo {
    name: string;
    /** A newer Ruimte may add one, here and to `kind`. */
    platform: 'ios' | 'android';
    kind: 'simulator' | 'physical';
    runtime: string;
}

export interface DeviceState {
    node: NodeRef;
    device: DeviceInfo;
    /** False when this machine has no such device right now. */
    present: boolean;
    state: 'booted' | 'shutdown' | 'transitioning' | null;
    /** The size of the last shot, which `tap` counts its pixels in. */
    screen: { width: number; height: number } | null;
    buttons: string[];
    can: { shot: boolean; input: boolean; type: boolean; launch: boolean };
}

/**
 * The launches of the project. `list` and `read` need `launches.read`, `create` and `edit` need `launches.write`, the rest
 * `launches.run`.
 */
export interface ProjectLaunches {
    /** Every launch of the project. */
    list(): Promise<Result<LaunchSummary[]>>;
    /** What it printed, the last `tail` lines of it with one. Null for a launch that has not run. */
    read(launch: LaunchRef, options?: { tail?: number }): Promise<Result<string | null>>;
    /** A group starts every launch in it. `list` and the event `launch.status` tell how far it is. */
    start(launch: LaunchRef): Promise<Result<void>>;
    restart(launch: LaunchRef): Promise<Result<void>>;
    /** Asks it to end, which `launch.status` tells of once it did. */
    stop(launch: LaunchRef): Promise<Result<void>>;
    /**
     * Adds a launch to this person's own launches. It starts only after a person approved it on this machine, so `start`
     * answers `refused` until then.
     */
    create(launch: NewLaunch): Promise<Result<LaunchRef>>;
    /** Changes a launch of the project's files. A change to what it runs waits for a person's approval again. */
    edit(launch: LaunchRef, patch: LaunchPatch): Promise<Result<void>>;
}

/** The routines of the project. `list` needs `routines.read`, `create` and `edit` need `routines.write`, the rest `routines.run`. */
export interface ProjectRoutines {
    /** Every routine of the project. */
    list(): Promise<Result<RoutineSummary[]>>;
    /** Starts a run now and answers its id, which `routine.finished` names once it ends. */
    run(routine: RoutineRef): Promise<Result<{ runId: string }>>;
    pause(routine: RoutineRef): Promise<Result<void>>;
    resume(routine: RoutineRef): Promise<Result<void>>;
    /**
     * Adds a routine to this person's own routines. It runs only after a person approved it on this machine, who reads what it
     * runs, when and in which mode.
     */
    create(routine: NewRoutine): Promise<Result<RoutineRef>>;
    /** Changes a routine of the project, also one the person made. A change to what it runs or when waits for a person's approval again. */
    edit(routine: RoutineRef, patch: RoutinePatch): Promise<Result<void>>;
}

/** One file of a version in Output, by its place among the files of that version. */
export interface ArtifactContents {
    artifact: ArtifactInfo;
    version: ArtifactVersion;
    file: ArtifactFileInfo;
    /** Null for a file that is no text. */
    text: string | null;
    truncated: boolean;
}

/** The project's Output. `list` and `read` need `artifacts.read`, `publish` needs `artifacts.write`. */
export interface ProjectArtifacts {
    /** Everything in the Output. */
    list(): Promise<Result<ArtifactSummary[]>>;
    /** The latest version and its first file unless `version` and `file` say otherwise. */
    read(artifact: ArtifactRef, options?: { version?: ArtifactVersionRef; file?: number }): Promise<Result<ArtifactContents>>;
    /**
     * The files themselves, as `text` or as `bytes`: at most 64, up to 2 MB together, past which it answers `limit`. A name is at
     * most 255 characters and the title 200. The same `key` makes a new version of the same artifact.
     * The same `requestId` makes a retry land once, which then answers `existing`.
     */
    publish(
        files: ({ name: string; text: string } | { name: string; bytes: Uint8Array })[],
        options?: {
            title?: string;
            kind?: 'report' | 'image' | 'build' | 'export' | 'recording' | 'page';
            key?: string;
            requestId?: string;
        }
    ): Promise<Result<{ artifact: ArtifactInfo; version: ArtifactVersion; existing: boolean }>>;
}

/**
 * The page in a browser node. `inspect` and `screenshot` need `browser.read`, the rest `browser.control`, which drives a page and
 * reads nothing of it.
 */
export interface ProjectBrowser {
    inspect(node: NodeRef): Promise<Result<BrowserState>>;
    navigate(node: NodeRef, url: string): Promise<Result<void>>;
    back(node: NodeRef): Promise<Result<void>>;
    forward(node: NodeRef): Promise<Result<void>>;
    /** `hard` loads it past the cache. */
    reload(node: NodeRef, options?: { hard?: boolean }): Promise<Result<void>>;
    /** Ends a load that still runs, with the page as far as it got. */
    stop(node: NodeRef): Promise<Result<void>>;
    /** The picture of the page as a PNG, or null when nobody has the page open. */
    screenshot(node: NodeRef): Promise<Result<Uint8Array | null>>;
}

/** A permission of an app on a device. */
export type DevicePermission = 'camera' | 'microphone' | 'photos' | 'contacts' | 'calendar' | 'reminders' | 'location' | 'motion' | 'media-library' | 'faceid';

/** What `devices.set` changes of what a device shows; what it leaves out stays. */
export interface DeviceSettings {
    appearance?: 'light' | 'dark';
    textSize?: 'small' | 'default' | 'large' | 'extra-large';
    /** `clean` shows a full battery and a fixed time, for a picture of an app. */
    statusBar?: 'clean' | 'default';
    /** `level` in whole percent. */
    battery?: { level: number; charging?: boolean };
    /** Null takes a simulated location away. */
    location?: { latitude: number; longitude: number } | null;
}

/**
 * The device in a device node. `list`, `inspect`, `screenshot` and `record` need `devices.read`, the rest `devices.control`.
 * Every call with `devices.control` answers `refused` while an agent operates the device or the person took it over, and so does
 * one the device has no tool for, such as Face ID on Android.
 */
export interface ProjectDevices {
    /** Every device of the machine, also one no node shows. */
    list(): Promise<Result<(DeviceInfo & { id: string; state: 'booted' | 'shutdown' | 'transitioning' })[]>>;
    inspect(node: NodeRef): Promise<Result<DeviceState>>;
    /** The picture of the screen as a PNG, and its size in the pixels `tap` and `swipe` count in. */
    screenshot(node: NodeRef): Promise<Result<{ png: Uint8Array; width: number; height: number }>>;
    /** Films the screen for 1 to 60 seconds and answers the MP4 once it is done. A video over 32 MB answers `limit`. */
    record(node: NodeRef, seconds: number): Promise<Result<Uint8Array>>;
    /** Boots a simulator or an emulator. `ready` is false when it was still starting after two minutes. A phone answers `refused`. */
    start(node: NodeRef): Promise<Result<{ state: 'booted' | 'shutdown' | 'transitioning'; ready: boolean }>>;
    /** A pixel of the last shot, counted from its left top corner. */
    tap(node: NodeRef, at: { x: number; y: number }): Promise<Result<void>>;
    /** From one pixel of the last shot to another, in `ms` milliseconds from 50 to 5000, 300 without it. */
    swipe(node: NodeRef, from: { x: number; y: number }, to: { x: number; y: number }, options?: { ms?: number }): Promise<Result<void>>;
    /** One of the `buttons` `inspect` answers. */
    button(node: NodeRef, button: string): Promise<Result<void>>;
    /** Types into what has the focus, at most 2000 characters. A newline is Return. */
    type(node: NodeRef, text: string): Promise<Result<void>>;
    set(node: NodeRef, settings: DeviceSettings): Promise<Result<void>>;
    /** Opens a link or an app scheme. */
    open(node: NodeRef, url: string): Promise<Result<void>>;
    /** One permission of an app, or all of them without `permission`. */
    permission(node: NodeRef, app: string, decision: 'grant' | 'revoke' | 'reset', permission?: DevicePermission): Promise<Result<void>>;
    /** A push to an app on a simulator, with `text` as its alert, at most 16,384 characters. */
    push(node: NodeRef, app: string, text: string): Promise<Result<void>>;
    /**
     * Enrolls Face ID or a fingerprint, or answers a check. `sensor` is the one of the platform without it: a face on iOS, a finger
     * on Android.
     */
    biometric(node: NodeRef, event: 'enroll' | 'unenroll' | 'match' | 'nomatch', options?: { sensor?: 'face' | 'finger' }): Promise<Result<void>>;
    /** Puts text on the clipboard of the device, at most 1,048,576 characters. No call reads it, since it may hold what the person copied. */
    setClipboard(node: NodeRef, text: string): Promise<Result<void>>;
    /** Installs an app from the project, such as an `.app` folder or an `.apk`, held to it as `files.readBytes` is. */
    install(node: NodeRef, path: string): Promise<Result<void>>;
    /** Adds up to 20 pictures and videos of the project to the photos of the device, held to it as `files.readBytes` is. */
    media(node: NodeRef, paths: string[]): Promise<Result<void>>;
    /** `app` is a bundle id on iOS or a package name on Android, here and in every call that takes one. */
    launch(node: NodeRef, app: string): Promise<Result<void>>;
    terminate(node: NodeRef, app: string): Promise<Result<void>>;
}

export interface OpenTerminal {
    /**
     * What a shell runs there instead of waiting for input, and the terminal ends with it: `terminal.exited` then has its exit code, and
     * `read` still answers what it printed. It is kept in no project file, so after the machine restarted the terminal is a plain shell.
     */
    command?: string;
    /** A profile of this extension, by its id. Without one it is a plain shell. Not beside `command`, which throws. */
    profile?: string;
    title?: string;
    cwd?: string;
    /**
     * Beside this node, on its canvas, in front or not; `not-found` for a node on no canvas. Without one, `client/` takes
     * the canvas in front, and `server/` makes a view of its own, as `client/` does with no canvas in front.
     */
    beside?: NodeRef;
}

export interface ProjectTerminals {
    /** Needs `terminals.read`. What the terminal shows now with what scrolled off, also after its command ended. */
    read(terminal: NodeRef): Promise<Result<string>>;
    /**
     * Needs `terminals.control`. Opens a terminal and starts it, so `write` reaches it at once. `terminal.exited` tells when
     * it ended: listen before you open it, since a short `command` may be over by the time you would start.
     */
    open(options?: OpenTerminal): Promise<Result<NodeRef>>;
    /**
     * Needs `terminals.control`. Types `text` as it is, so end a line with `\n` to run it. Answers `refused` for a terminal this
     * extension did not open itself, and while an agent in it waits for the person. At most 65,536 characters
     * in one call.
     */
    write(terminal: NodeRef, text: string): Promise<Result<void>>;
    /**
     * Needs `terminals.control`. Ends the shell and everything running in it, false when none ran. The terminal stays, and its
     * screen is gone. Answers `refused` for a terminal this extension did not open itself.
     */
    stop(terminal: NodeRef): Promise<Result<boolean>>;
    /**
     * Needs `terminals.control`. Ends it as `stop` does and takes it off its canvas or out of the sidebar, without asking a person.
     * Answers `refused` for a terminal this extension did not open itself, and `not-found` for one that is gone.
     */
    close(terminal: NodeRef): Promise<Result<void>>;
}

/**
 * A cell as the database gave it: a large number, a decimal or a date as the text the server writes for it. Bytes come
 * as hex, with their whole `length` only when the hex is cut off, and a long text cut off as `preview` with its whole `length`.
 */
export type DatabaseValue =
    | string
    | number
    | boolean
    | null
    | { kind: 'binary'; hex: string; length?: number }
    | { kind: 'longText'; preview: string; length: number };

/** The schemas of a connection and the tables and views of one of them, or of all where the connection names no database. */
export interface DatabaseTables {
    schemas: string[];
    /** `kind` is such as `table` or `view`. `rowEstimate` is what the server guesses, null where it does not. */
    tables: { schema: string; name: string; kind: string; rowEstimate: number | null }[];
}

export interface DatabaseTable {
    schema: string;
    name: string;
    kind: string;
    /** `type` as the server writes it, and `defaultValue` as SQL. */
    columns: { name: string; type: string; nullable: boolean; defaultValue: string | null; autoIncrement: boolean; generated: boolean }[];
    primaryKey: string[];
    indexes: { name: string; columns: string[]; unique: boolean; primary: boolean }[];
    foreignKeys: {
        name: string | null;
        columns: string[];
        references: { schema: string; table: string; columns: string[] };
        onUpdate: string | null;
        onDelete: string | null;
    }[];
}

/** Needs `database.read`. Every call runs on a read-only session, on the connections the person lets agents use. */
export interface ProjectDatabase {
    /** Every connection the person lets agents use. */
    connections(): Promise<Result<(DatabaseConnectionRef & { name: string })[]>>;
    tables(connection: DatabaseConnectionRef, options?: { schema?: string }): Promise<Result<DatabaseTables>>;
    /** A table or a view, in `schema` or in the database the connection names. */
    describe(connection: DatabaseConnectionRef, table: string, options?: { schema?: string }): Promise<Result<DatabaseTable>>;
    /** One SELECT or WITH statement. */
    query(connection: DatabaseConnectionRef, sql: string): Promise<Result<{ columns: string[]; rows: DatabaseValue[][]; hasMore: boolean }>>;
}

/** What runs under one terminal or chat of the project. */
export interface NodeProcesses {
    node: NodeRef;
    /** Percent of one core, so above 100 for work on several. Null when nothing of it could be read yet. */
    cpu: number | null;
    /** Bytes. */
    memory: number | null;
    /** The busiest ones. */
    processes: { pid: number; name: string; cpu: number | null; memory: number | null }[];
    /** How many more run than `processes` holds. */
    more: number;
}

/** What the machine warns the person of about a terminal or a chat. */
export interface ProcessAlert {
    node: NodeRef;
    /**
     * `silent`: an agent at work wrote nothing for long. `busy-after-turn`: it still computes after its turn. `memory`: a process
     * takes much memory. `agent-gone`: the agent is no longer there. `orphan`: a process stayed behind after its terminal. A newer
     * Ruimte may add one.
     */
    kind: 'silent' | 'busy-after-turn' | 'memory' | 'agent-gone' | 'orphan';
    process: string | null;
    /** Epoch milliseconds. */
    since: number;
    /** Percent of one core for `busy-after-turn`, bytes for `memory`. */
    value: number | null;
}

/** Needs `processes.read`. No call signals a process: that is the person's. */
export interface ProjectProcesses {
    /**
     * The machine as a whole and what the terminals and chats of the project run, with at most `limit` processes of each, 5 without
     * it and 20 at most. `cpu` counts since the reading before, so it is null in the first one. The machine measures at most once in
     * two seconds. Answers `unavailable` on a machine that cannot measure.
     */
    list(options?: {
        limit?: number;
    }): Promise<Result<{ at: number; cpu: number | null; memoryUsed: number | null; memoryTotal: number; nodes: NodeProcesses[] }>>;
    /** Every warning that stands now, about a process of a terminal or chat of the project. */
    alerts(): Promise<Result<ProcessAlert[]>>;
}

export interface UsageSummary {
    from: string;
    to: string;
    tokens: number;
    /** US dollars at list price, over the models with a known price. Null when none has one. */
    costUsd: number | null;
    sessions: number;
    /** The most used first. */
    models: { provider: string; model: string; tokens: number; costUsd: number | null }[];
    /** The share of the project, or null when nothing was used in it. Its `costUsd` leaves out a model without a known price. */
    project: { tokens: number; costUsd: number } | null;
}

/** Needs `usage.read`. What the CLIs on the machine used, over every project, and never by which account. */
export interface ProjectUsage {
    /** From one day to another as `YYYY-MM-DD` on the clock of the machine, both included. The last seven days without them. */
    summary(options?: { from?: string; to?: string }): Promise<Result<UsageSummary>>;
    /** The plan windows as the CLIs last reported them. `used` runs from 0 to 1, `resetsAt` is in epoch milliseconds. */
    limits(): Promise<Result<{ provider: string; plan: string | null; windows: { label: string; used: number; resetsAt: number | null }[] }[]>>;
}

export interface ProjectProviders {
    /**
     * The CLIs installed on the machine with their models: what `provider` and `model` of the other calls take. Needs no permission,
     * since it holds names and nothing of what runs.
     */
    list(): Promise<Result<{ id: string; name: string; models: { id: string; name: string }[] }[]>>;
}

/** A place in a file, with lines and columns from 1. A column counts characters. */
export interface TextPosition {
    line: number;
    column: number;
}

/** A stretch of a file of the project, by its path in the folder. */
export interface CodeLocation extends TextPosition {
    path: string;
    endLine: number;
    endColumn: number;
}

/** A language server that was asked, such as `typescript`. `state` is `ready` for one that answered; `message` says why another did not. */
export interface LanguageServerInfo {
    kind: string;
    state: string;
    message: string | null;
}

/** An error, a warning or a hint in a file. `server` found it, and `source` is what it names as its own, such as `eslint`. */
export interface CodeProblem extends CodeLocation {
    severity: 'error' | 'warning' | 'information' | 'hint';
    server: string;
    source: string | null;
    code: string | null;
    message: string;
}

export interface CodeSymbol extends TextPosition {
    endLine: number;
    endColumn: number;
    name: string;
    /** Such as `class`, `method` or `enum-member`. */
    kind: string;
    detail: string | null;
    /** 0 at the top of the file, 1 inside that. The list is in reading order. */
    depth: number;
}

/** Where a name is. `outside` counts the places outside the project folder, such as in a library, which are named nowhere. */
export interface CodeLocations {
    servers: LanguageServerInfo[];
    locations: CodeLocation[];
    outside: number;
}

/**
 * What the language servers of the project know of its code. Needs `language.read`. A file is held to the project as
 * `files.readText` is, and read as an editor has it, unsaved edits included. A server the person did not install never answers.
 */
export interface ProjectLanguage {
    /** What the servers find in one file now. */
    diagnostics(path: string): Promise<Result<{ servers: LanguageServerInfo[]; problems: CodeProblem[] }>>;
    /**
     * What is known of the whole project, at most 500, `truncated` past that: the last check of the servers that run and what
     * extensions reported. `checked` is false until the person ran that check, which no call starts. Answers `not-found` when
     * nothing reports for the whole project.
     */
    problems(): Promise<Result<{ problems: CodeProblem[]; truncated: boolean; checked: boolean }>>;
    /** The type and the documentation of the name there, as markdown; null where there is none. */
    hover(path: string, at: TextPosition): Promise<Result<{ servers: LanguageServerInfo[]; text: string | null }>>;
    definition(path: string, at: TextPosition): Promise<Result<CodeLocations>>;
    /** Every use, the definition included. */
    references(path: string, at: TextPosition): Promise<Result<CodeLocations>>;
    symbols(path: string): Promise<Result<{ servers: LanguageServerInfo[]; symbols: CodeSymbol[] }>>;
}

/**
 * A view `views.create` makes. A terminal and a chat have calls of their own, `terminals.open` and `agents.start`, each behind
 * its own permission. A `file` is held to the project as `files.readText` is, and a `database` view shows the rows of one table. A
 * `name` is at most 120 characters, a `url` 8192. A name is a plain string and no {@link Text}, since it lands in the project, which others read in
 * their own language without your extension; the same holds for a title, a note and the words of a drawing or a diagram.
 */
export type NewView =
    | { kind: 'canvas' | 'drawing' | 'diagram' | 'subheader'; name: string }
    | { kind: 'separator' }
    | { kind: 'file'; path: string; name?: string }
    | { kind: 'browser'; url: string; name?: string }
    | { kind: 'database'; connection: DatabaseConnectionRef; table: string; schema?: string; name?: string };

/** The views of the project, each the person's own until they share it. Everything that changes one needs `views.write`. */
export interface ProjectViews {
    /** Needs `context.read`. In the order of the sidebar, dividers included. */
    list(): Promise<Result<ViewInfo[]>>;
    /**
     * At the end of the sidebar. `client/` opens a canvas, a drawing and a diagram it makes, as a person's new one opens. A project
     * holds at most 100 views, and one more answers `limit`.
     */
    create(view: NewView): Promise<Result<ViewRef>>;
    rename(view: ViewRef, name: string): Promise<Result<void>>;
    /** A canvas, a drawing or a diagram with all it holds, right under the first and not opened. Any other kind answers `refused`. */
    duplicate(view: ViewRef): Promise<Result<ViewRef>>;
    /** A Lucide name from the set a person picks from, or null to take it off. Any other name and a divider answer `refused`. */
    setIcon(view: ViewRef, icon: string | null): Promise<Result<void>>;
}

export interface ContextSource {
    id: string;
    /** Such as `text`, `terminal`, `chat`, `browser`, `file` or `extension`; a newer Ruimte may add one. */
    kind: string;
    title: string;
    text: string;
}

/** What an agent reads along a line. Needs `context.read`. */
export interface ProjectContext {
    /** Each node in `nodes`, at most 100, and every node on `view`, each once. Naming neither reads nothing. */
    read(of: { nodes?: NodeRef[]; view?: ViewRef }): Promise<Result<ContextSource[]>>;
}

/** A node of this extension's own on a canvas, as `canvas.ownNodes` answers it. */
export interface ExtensionNode<Data = Json> extends NodeRef {
    /** The id it gave `defineNode`. */
    type: string;
    title: string;
    /** As it was stored: a client migrates data of an older `dataVersion` only once it draws the node. */
    data: Data;
    /** The `dataVersion` of `defineNode` the data was written in, 1 for a node from before any version. */
    dataVersion: number;
    /** Names this `data`, to hand `canvas.update` so it changes only what was read. */
    version: string;
    /** The canvas it stands on. */
    view: ViewRef;
}

/** Where a new node goes. */
export interface NodePlace {
    /** Right of this node, on its canvas. */
    beside?: NodeRef;
    /**
     * The canvas it goes on. Without one it is the canvas of `beside`, or else the canvas in front in `client/` and the project's first
     * canvas in `server/`.
     */
    view?: ViewRef;
}

/** What `canvas.update` changes of a node; what it leaves out stays. */
export interface NodePatch<Data = Json> {
    title?: string;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    /** Null takes the color off. A note takes its paper from it. A node of an extension draws its own look, so it answers `refused`. */
    color?: NodeColor | null;
    /**
     * Takes the place of what a node of this extension's own held, as the setter of `useNodeData` does. More than 256 KB as
     * JSON answers `limit`, since it lands in the project file a team commits. Any other node answers `refused`.
     */
    data?: Data;
    /**
     * The version of `canvas.ownNodes` this `data` was made from. The update answers `conflict` once the node holds other data, and
     * changes nothing of it. Without one it writes over whatever is there.
     */
    version?: string;
    /**
     * The `dataVersion` the shape of `data` belongs to, so a client does not migrate it again; without one the node keeps the
     * version it had. Only together with `data`: on its own it is a wrong argument.
     */
    dataVersion?: number;
}

/** A loose text on a canvas, by the id `canvas.texts` and `canvas.createText` answer. */
export interface TextRef {
    id: string;
}

/** A loose text as `canvas.texts` answers it. */
export interface CanvasText extends TextRef {
    text: string;
    color: NodeColor | null;
    /** The point it starts at: its left top corner. */
    x: number;
    y: number;
    /** The canvas it stands on. */
    view: ViewRef;
}

/** What `canvas.updateText` changes; what it leaves out stays. */
export interface TextPatch {
    text?: string;
    x?: number;
    y?: number;
    /** Null takes the color off. */
    color?: NodeColor | null;
}

/**
 * The canvases of the project. Everything that changes one needs `canvas.write`, and what makes a node answers `no-canvas` where
 * there is no canvas for it. In `client/` a write lands in the canvas a person has open, where they can undo it; from `server/`
 * a client that has the project open shows it at once. A canvas holds at most 500 nodes, and one more answers `limit`. A title is at
 * most 200 characters.
 */
export interface ProjectCanvas {
    /** Needs `context.read`. Every node on every canvas of the project, or on `view` alone. */
    nodes(options?: { view?: ViewRef }): Promise<Result<NodeInfo[]>>;
    /** Needs `context.read`. Every loose text on every canvas of the project, or on `view` alone. */
    texts(options?: { view?: ViewRef }): Promise<Result<CanvasText[]>>;
    /** Every node of this extension's own on the canvases of the project, of `type` only with one. Needs no permission. */
    ownNodes<Data = Json>(options?: { type?: string }): Promise<Result<ExtensionNode<Data>[]>>;
    createNote(text: string, options?: NodePlace & { title?: string; color?: NodeColor }): Promise<Result<NodeRef>>;
    /** A file of the project, held to it as `files.readText` is. */
    createFile(path: string, options?: NodePlace): Promise<Result<NodeRef>>;
    createBrowser(url: string, options?: NodePlace): Promise<Result<NodeRef>>;
    /**
     * A node of this extension's own, by the id it gave `defineNode`. `client/` starts it with the title, the size and the
     * `initialData` of that definition; `server/` does not know them, so there it takes what you give and the size of a plain node.
     */
    createNode<Data = Json>(type: string, options?: NodePlace & { data?: Data; dataVersion?: number; title?: string }): Promise<Result<NodeRef>>;
    update<Data = Json>(node: NodeRef, patch: NodePatch<Data>): Promise<Result<void>>;
    /** Takes the place of what the note said. More than 256 KB answers `limit`, here and wherever a call writes a note or a text. */
    writeNote(node: NodeRef, text: string): Promise<Result<void>>;
    /** Text on the canvas itself, in no node. */
    createText(text: string, options?: NodePlace): Promise<Result<TextRef>>;
    /** Changes the words, the place and the color of a loose text. Its place goes to the grid, and a group it lands in takes it in. */
    updateText(text: TextRef, patch: TextPatch): Promise<Result<void>>;
    /**
     * A copy a step down and to the right. The copy of a group is an empty frame. A chat, a terminal, a design and a node of an
     * extension answer `refused`: `agents.start`, `terminals.open` and `createNode` make a new one.
     */
    duplicate(node: NodeRef): Promise<Result<NodeRef>>;
    /**
     * Moves nodes and texts of one canvas, at most 100 at a time, to another, with all the groups among them hold, keeping every id
     * and session. Items on different canvases answer `refused`, as `arrange` does. A line to what stays behind is cut, so a move that cuts one answers `refused` until you pass `dropLines`. So does
     * one a person has to make themselves, since it would change who sees the nodes.
     */
    moveToView(items: (NodeRef | TextRef)[], view: ViewRef, options?: { dropLines?: boolean }): Promise<Result<void>>;
    /**
     * Lines up nodes of one canvas, in front or not, from the left top of the box they stand in. All of them move or none: nodes on
     * different canvases answer `refused`, and one that is gone `not-found`. A group takes along what it holds, so a group named
     * with a node inside it answers `refused`. So does a canvas on screen whose nodes the person locked in place, here and for a
     * place in `update` and `updateText`. A size in `update` answers `refused` where they locked the sizes.
     */
    arrange(nodes: NodeRef[], layout: 'row' | 'column' | 'grid'): Promise<Result<void>>;
    /** A group around nodes of one canvas, which it answers. Nodes on different canvases answer `refused`, as `arrange` does. */
    group(nodes: NodeRef[]): Promise<Result<NodeRef>>;
    /**
     * Draws a line between two nodes of one canvas, along which an agent at either end reads the other. `not-found` when the two are not
     * on one canvas, `refused` for a node to itself or a folded one. Two that are linked already are fine.
     */
    link(from: NodeRef, to: NodeRef): Promise<Result<void>>;
    /** Takes away the line between two nodes, whichever way it runs. */
    unlink(from: NodeRef, to: NodeRef): Promise<Result<void>>;
}

/** A color of a drawing or a diagram by its name, so it follows the theme. `ink` is the color of text. */
export type DrawingColor = 'ink' | 'muted' | 'accent' | 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple' | 'pink';

/**
 * Where an element of a drawing stands and how it looks, for every kind. Coordinates are pixels at 100% zoom, y down. The names are
 * those of the drawing file in the project, so `w` and `h` are its width and height.
 */
export interface DrawingElementLook {
    /** The left top corner of its box. */
    x: number;
    y: number;
    w: number;
    h: number;
    /** In radians around its center. */
    angle?: number;
    /** `ink` on a new element without one. */
    stroke?: DrawingColor;
    /** 2 on a new element without one. */
    strokeWidth?: 1 | 2 | 4;
    strokeStyle?: 'solid' | 'dashed' | 'dotted';
    fill?: 'none' | 'solid' | 'hachure';
    fillColor?: DrawingColor;
    /** From straight, 0, to loose, 2. Without one it is 1. */
    roughness?: 0 | 1 | 2;
}

/** The words of a `text` or a `note`. */
export interface DrawingElementText {
    text: string;
    /** A whole number from 12 to 96, 20 on a new element without one. */
    size?: number;
    /** `hand` without one. */
    font?: 'hand' | 'sans' | 'mono';
    align?: 'left' | 'center' | 'right';
}

/** An element `drawings.edit` adds. A `note` is a sheet of paper in `fillColor` with its text on it. */
export type NewDrawingElement = DrawingElementLook &
    (
        | { kind: 'rect'; radius?: number }
        | { kind: 'diamond' | 'ellipse' }
        /** At least two points, from `x` and `y`, whose bounds are the box. An arrow is a line with a head. */
        | { kind: 'line'; points: [x: number, y: number][]; arrowStart?: boolean; arrowEnd?: boolean }
        /** A stroke of a pen: at least one point, from `x` and `y`, each with an optional pressure from 0 to 1. */
        | { kind: 'freehand'; points: [x: number, y: number, pressure?: number][] }
        | ({ kind: 'text' | 'note' } & DrawingElementText)
    );

/** An element of a drawing as `drawings.read` answers it. */
export type DrawingElement = NewDrawingElement & {
    id: string;
    /** The person locked it, so an edit that names it answers `refused`. */
    locked?: boolean;
};

/** What changes of one element; what it leaves out stays, and so does its kind. A field another kind has answers `refused`. */
export interface DrawingElementPatch extends Partial<DrawingElementLook>, Partial<DrawingElementText> {
    id: string;
    /** Of a `rect`. */
    radius?: number;
    /** Of a `line` or a `freehand`, whole. */
    points?: [x: number, y: number, pressure?: number][];
    /** Of a `line`. */
    arrowStart?: boolean;
    arrowEnd?: boolean;
}

export interface Drawing {
    /** Goes up with every write. */
    rev: number;
    /** From back to front. */
    elements: DrawingElement[];
}

/** One edit of a drawing: all of it lands, or none. What is added goes on top, in the order given. */
export interface DrawingEdit {
    /** The `rev` of the read this edit builds on. */
    rev: number;
    add?: NewDrawingElement[];
    update?: DrawingElementPatch[];
    /** The ids of the elements that go. */
    remove?: string[];
}

/** The drawings of the project, by the view of kind `drawing` each one is. Any other view answers `not-found`. */
export interface ProjectDrawings {
    /** Needs `context.read`. A drawing nobody drew in yet is at `rev` 0, without elements. */
    read(view: ViewRef): Promise<Result<Drawing>>;
    /**
     * Needs `canvas.write`. Builds on the drawing as it is now, so what a person draws meanwhile stays. It answers `conflict` when
     * an element it updates or removes changed after `rev`. `added` has the ids of the new elements in the order of `add`. More
     * than 200 elements in one edit, 5000 in the drawing or 2 MB as JSON answers `limit`.
     */
    edit(view: ViewRef, edit: DrawingEdit): Promise<Result<{ rev: number; added: string[] }>>;
}

/** Every `label` and `title` of a diagram is a plain string and no {@link Text}, since it lands in the project, where others read it without your extension. */
export interface DiagramNode {
    id: string;
    label: string;
    /** A second line in smaller type. */
    sub?: string;
    /** `rect` without one. */
    shape?: 'rect' | 'round' | 'pill' | 'diamond' | 'cylinder';
    tone?: DrawingColor;
    /** Where a person dragged it. Without one the layout places it, so leave it out of a node you add. */
    pos?: [x: number, y: number];
}

/** A box around nodes. A node is in one group at most, and a group holds no groups. */
export interface DiagramGroup {
    /** Shares its namespace with the ids of the nodes. */
    id: string;
    label: string;
    /** The ids of its nodes. */
    wraps: string[];
    tone?: DrawingColor;
}

export interface DiagramEdge {
    /** The ids of two nodes, never of a group. */
    from: string;
    to: string;
    label?: string;
    style?: 'solid' | 'dashed' | 'dotted';
    tone?: DrawingColor;
}

/** What is connected to what. Ruimte computes the layout from it. */
export interface Diagram {
    /** Goes up with every write. */
    rev: number;
    title: string;
    /** Which way the arrows run. */
    direction: 'right' | 'down';
    nodes: DiagramNode[];
    groups: DiagramGroup[];
    edges: DiagramEdge[];
}

/** The diagrams of the project, by the view of kind `diagram` each one is. Any other view answers `not-found`. */
export interface ProjectDiagrams {
    /** Needs `context.read`. A diagram nobody wrote yet is at `rev` 0 and empty. */
    read(view: ViewRef): Promise<Result<Diagram>>;
    /**
     * Needs `canvas.write`. Replaces the whole diagram, where `drawings.edit` changes single elements, since an edge has no id to
     * change it by. So pass on every `pos` you read. It answers `conflict` when the diagram moved on after `rev`, `limit` for more
     * than 100 nodes, 120 edges or 2 MB as JSON, and `refused` for an id that is there twice or an edge or a group that names a node
     * the diagram has not.
     */
    write(view: ViewRef, diagram: Diagram): Promise<Result<{ rev: number }>>;
}

/**
 * What an extension does in one project, the same on both sides. In `client/` each area is an export of its own for the project
 * in front; in `server/`, `inProject(project)` answers them for that project. A call without its permission answers
 * `permission-denied`, and in `client/` one with no project open answers `no-project`. A call that answers a bare array answers all
 * there is. One that may leave something out answers an object with `truncated`.
 *
 * A `kind`, a `state`, a `status`, an `end` and an error code that Ruimte answers can grow: a minor version may add a value to the
 * ones its type lists, and a machine newer than your build sends it. Give a `switch` over one a `default`. A value you hand to a call
 * is held to the list.
 */
export interface ProjectApi {
    files: ProjectFiles;
    git: ProjectGit;
    worktrees: ProjectWorktrees;
    canvas: ProjectCanvas;
    views: ProjectViews;
    drawings: ProjectDrawings;
    diagrams: ProjectDiagrams;
    chats: ProjectChats;
    plans: ProjectPlans;
    agents: ProjectAgents;
    launches: ProjectLaunches;
    routines: ProjectRoutines;
    artifacts: ProjectArtifacts;
    terminals: ProjectTerminals;
    browser: ProjectBrowser;
    devices: ProjectDevices;
    database: ProjectDatabase;
    language: ProjectLanguage;
    context: ProjectContext;
    processes: ProjectProcesses;
    usage: ProjectUsage;
    providers: ProjectProviders;
}

/**
 * What happens in a project, each naming what it is about by a ref. `client/` hears the project in front. `server/` hears every
 * project of the machine, each event with its `project`. One that needs a permission the manifest does not ask for is never heard.
 */
export interface ProjectEvents {
    /** In `server/` this needs `context.read`. */
    'node.added': { node: NodeInfo };
    /**
     * Something of its {@link NodeInfo} is another: its canvas, place, title, color, group, lines, or whether a group hides it. Not what
     * its agent does, which `agent.status` tells, and not its data or the text of a note. In `server/` this needs `context.read`.
     */
    'node.changed': { node: NodeInfo };
    /** It left the project; one that moved to another canvas changed. In `server/` this needs `context.read`. */
    'node.removed': { node: NodeRef };
    /** In `server/` this needs `context.read`. */
    'view.added': { view: ViewInfo };
    /** Its name changed, not what is on it. In `server/` this needs `context.read`. */
    'view.changed': { view: ViewInfo };
    /** In `server/` this needs `context.read`. */
    'view.removed': { view: ViewRef };
    /**
     * The agent in a chat or a terminal changed what it is doing. One that goes says `stopped` last: its CLI ended, or its chat, its
     * terminal or the whole project closed. Nothing comes for a machine that restarts, since `server/` starts anew with it, and a client
     * follows it again: read `agents.list` there. Needs `agents.status`.
     */
    'agent.status': { node: NodeRef; status: AgentStatus; activity: AgentActivity };
    /**
     * A terminal this extension opened ended, once each time it ran. `exitCode` is that of its shell or of the `command` it was opened
     * with, and null when it was cut short: by `stop` or `close`, or because a person closed it or its project. A listener from before
     * `open` hears it, always after the answer of `open`; one that starts after that answer may miss a short command. Needs `terminals.control`.
     */
    'terminal.exited': { terminal: NodeRef; exitCode: number | null };
    /**
     * A chat's turn ended, which waiting on a person does not do. `end` is `stopped` when someone cut it short and `failed` when it
     * ran into an error or a limit. Needs `chats.read`.
     */
    'chat.turnFinished': { chat: NodeRef; turn: TurnRef; end: 'done' | 'stopped' | 'failed' };
    /**
     * Something new in a chat's thread: an `item` (a message, a tool call or another part) came or changed, an item's `text`
     * grew, the chat's `info` (its status or model) changed, or a `reset` replaced its thread. `item` is the id of the item,
     * null for `info` and `reset`. `chats.read` with `since` reads only what came after a `seq`. Needs `chats.read`.
     */
    'chat.event': { chat: NodeRef; seq: number; change: 'item' | 'text' | 'info' | 'reset'; item: string | null };
    /** A launch started, came up, is being stopped or ended. `exitCode` is null until it ended. Needs `launches.read`. */
    'launch.status': { launch: LaunchRef; state: 'starting' | 'running' | 'stopping' | 'exited'; exitCode: number | null };
    /** A run of a routine ended. Needs `routines.read`. */
    'routine.finished': { routine: RoutineRef; runId: string; state: 'done' | 'failed' };
    /** A new version landed in the project's Output, also the first of an artifact. Needs `artifacts.read`. */
    'artifact.published': { artifact: ArtifactRef; version: ArtifactVersionRef };
    /**
     * The working tree or the state of the project folder's repository changed. `paths` are relative to the project folder, null when
     * the machine could not name them all or git's own state moved. Only while the project is open, and only while `git.status` says
     * `live`: a repository that is large or slow is not followed. Needs `git.read`.
     */
    'git.changed': { paths: string[] | null };
    /**
     * In `client/` the window went to this project; in `server/` its first client opened it, and this needs `projects.read`. One that is
     * open already when a listener starts comes first, a moment later, on both sides.
     */
    'project.opened': { project: ProjectInfo };
    /**
     * In `client/` the window left this project; in `server/` its last client closed it, and this needs `projects.read`. A client that only
     * loses its connection closes nothing, so neither side hears it then.
     */
    'project.closed': { project: ProjectRef };
}
