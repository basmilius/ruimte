import { join } from 'node:path';
import { bestEffort } from '../best-effort.ts';
import type { MachineHome } from '../disk/machine-home.ts';
import { SharedWatch } from '../disk/shared-watch.ts';
import type { EndpointIdentity } from '../endpoint-id.ts';
import { errorText } from '../error-text.ts';
import { forgetSearchCache } from '../fs/search.ts';
import { FolderWatcher } from '../fs/watch.ts';
import { BundleStore } from '../git/bundles.ts';
import { Checkpoints } from '../git/checkpoints.ts';
import { IgnoredCopies } from '../git/ignored-copies.ts';
import { MergeProposals } from '../git/merge-proposals.ts';
import { forgetRepos, provideAddedFolders } from '../git/repo-cache.ts';
import { readGit } from '../git/run.ts';
import { GitStatusWatcher } from '../git/status-watcher.ts';
import { readStatusAt } from '../git/status.ts';
import { agentsWorkingIn, worktreeAgents } from '../git/worktree-agents.ts';
import { checkoutHost, type CheckoutHost } from '../git/worktree-host.ts';
import { WorktreeMerge } from '../git/worktree-merge.ts';
import { WorktreePorts } from '../git/worktree-ports.ts';
import { WorktreeSets } from '../git/worktree-sets.ts';
import type { WorktreeTestStore } from '../git/worktree-tests.ts';
import type { Worktrees } from '../git/worktrees.ts';
import { GitHubProvider } from '../hosts/providers/github/github-provider.ts';
import { HostRegistry } from '../hosts/registry.ts';
import { ShownChanges } from '../hosts/shown-changes.ts';
import { AddedFolders } from '../projects/added-folders.ts';
import type { PeerLinks } from '../projects/peer-links.ts';
import type { AgentWorkBundle } from './agent-work.ts';
import type { AgentsBundle } from './agents.ts';
import { cardPorts } from './card-ports.ts';
import type { LaunchesBundle } from './launches.ts';
import type { DaemonSeams } from './seams.ts';

/* The folders of projects as files and as checkouts. */
export interface GitBundle {
    /* One platform watcher per folder for the file tree, git status and the language servers together. */
    watches: SharedWatch;
    folders: FolderWatcher;
    statuses: GitStatusWatcher;
    worktrees: Worktrees;
    /* The worktree sets that branch every repository of a project folder at once. */
    sets: WorktreeSets;
    /* The ignored files a person chose for every new worktree of a project. */
    ignoredCopies: IgnoredCopies;
    /* The port each worktree has for its launches. */
    ports: WorktreePorts;
    /* The checkouts outside each project a person handed its agents. */
    addedFolders: AddedFolders;
    /* How the launch after a worktree chat went, per worktree. */
    tests: WorktreeTestStore;
    merges: WorktreeMerge;
    /* The cards in which an agent below Full access asks a person to let its merge run the repository's hooks. */
    mergeProposals: MergeProposals;
    checkouts: CheckoutHost;
    /* The nodes of the agents in a turn on the files of these checkouts. */
    workingIn(checkouts: readonly string[]): Promise<string[]>;
    /* The bundles written for and received from other machines. */
    bundles: BundleStore;
    checkpoints: Checkpoints;
    /* The code hosts the checkouts' remotes are on, read through the person's own CLIs. */
    hosts: HostRegistry;
    /* The changes on them a person looks at. */
    shownChanges: ShownChanges;
}

export function wireGit(
    home: string,
    identity: EndpointIdentity,
    machineHome: MachineHome,
    agents: AgentsBundle,
    work: AgentWorkBundle,
    { worktreeTests: tests, namedPorts, runner: launches }: Pick<LaunchesBundle, 'worktreeTests' | 'namedPorts' | 'runner'>,
    peers: PeerLinks,
    folderOf: (projectId: string) => string | null,
    ownPorts: () => readonly number[],
    seams: Pick<DaemonSeams, 'clock' | 'git'>
): GitBundle {
    const watches = new SharedWatch();
    watches.onBurst(forgetSearchCache);
    watches.onBurst(forgetRepos);
    const folders = new FolderWatcher(process.platform, watches);
    const statuses = new GitStatusWatcher(
        process.platform,
        watches,
        () => seams.clock.now(),
        (root) => readStatusAt(root, (top) => machineHome.stateWithin(top))
    );
    const everyone = { chats: () => agents.chats.list(), sessions: () => agents.sessions.list() };
    const agentsInWorktrees = worktreeAgents({
        ...everyone,
        stopNode: (nodeId, reason) => work.endChildren.stopNode(nodeId, reason)
    });
    const worktrees = seams.git.worktrees({
        home,
        agents: agentsInWorktrees,
        now: () => seams.clock.now(),
        checkoutRoot: () => identity.worktreeRoot,
        foreign: {
            branches: () => peers.peerBranches(),
            folders: () => peers.worktreeFolders(),
            untrust: (path, branch) => peers.untrustFolder(path, branch)
        }
    });
    const ignoredCopies = new IgnoredCopies({
        path: join(home, 'worktree-files.json'),
        folderOf,
        repos: (folder) => worktrees.repos(folder),
        checkoutOf: (folder) => worktrees.checkoutOf(folder),
        machineHome
    });
    worktrees.provideFiles((worktree) => ignoredCopies.copyInto(worktree));
    const ports = new WorktreePorts({
        path: join(home, 'worktree-ports.json'),
        denied: ownPorts,
        launchPorts: namedPorts,
        answers: seams.git.portAnswers
    });
    worktrees.providePorts(async (projectId, path, wanted) => (await ports.portFor(projectId, path, wanted))?.port ?? null);
    worktrees.onRemoved((path) => ports.forget(path));
    worktrees.onRemoved((path) => tests.forget(path));
    worktrees.onRemoved((path) => void launches.worktreeRemoved(path));
    tests.onChange((path) => {
        worktrees
            .checkoutOf(path)
            .then(({ main }) => worktrees.announce(main))
            .catch((e: unknown) => console.warn(`Telling clients how the tests in ${path} went failed:`, errorText(e)));
    });
    const merges = new WorktreeMerge(worktrees, agentsInWorktrees);
    const sets = new WorktreeSets(worktrees, agentsInWorktrees);
    const addedFolders = new AddedFolders({ home, worktreeFolder: () => worktrees.checkoutFolder() });
    provideAddedFolders((folder) => addedFolders.ofFolder(folder));
    // A chat's CLI asks for its folders as it starts, which cannot wait on the disk.
    addedFolders.load().catch((e: unknown) => console.warn('Reading the added folders failed:', errorText(e)));
    worktrees.sets.load().catch((e: unknown) => console.warn('Reading the worktree sets failed:', errorText(e)));
    const mergeProposals = new MergeProposals(cardPorts(() => agents));
    tests.onChange((path) => void bestEffort('Reading a worktree again for the card that asks to merge it', mergeProposals.refresh(path)));
    const hosts = new HostRegistry({
        providers: [new GitHubProvider(seams.git.gh)],
        repos: (folder) => worktrees.repos(folder),
        remoteOf: async (path) => (await readGit(['remote', 'get-url', 'origin'], path))?.trim() || null,
        branchOf: async (path) => (await readGit(['branch', '--show-current'], path))?.trim() || null,
        now: () => seams.clock.now()
    });
    const bundles = new BundleStore(home);
    // Nothing is in flight at start, so what an earlier run left is of no one.
    bundles.sweep().catch((e: unknown) => console.warn('Clearing the bundles failed:', errorText(e)));
    return {
        watches,
        folders,
        statuses,
        worktrees,
        sets,
        ignoredCopies,
        ports,
        addedFolders,
        tests,
        merges,
        mergeProposals,
        checkouts: checkoutHost(worktrees, sets),
        workingIn: (checkouts) => agentsWorkingIn(everyone, checkouts),
        bundles,
        checkpoints: agents.checkpoints,
        hosts,
        shownChanges: new ShownChanges(hosts, () => seams.clock.now())
    };
}
