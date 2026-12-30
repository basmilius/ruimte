export type { UpdateState } from '@adecore/shell/bridge';

/* Which releases the updater offers: finished ones only, or betas as well. */
export type UpdateTrack = 'stable' | 'prerelease';

/* `unseen` is a turn that ended while nobody looked. */
export type AgentActivityGroup = 'needs-you' | 'unseen' | 'working';

/* An agent behind the counts, in one group only. */
export interface AgentActivityItem {
    /* The page's own, the same in every window that has the agent. */
    id: string;
    title: string;
    /* The name of its project, empty for a chat of Home. */
    project: string;
    /* The key a window claims to show that project (`claimWindow`), null for a chat of Home. */
    window: string | null;
    group: AgentActivityGroup;
}

/* What the agents in every open project a window knows of add up to. The client counts it; the shell badges the dock and asks before quitting. */
export interface AgentActivity {
    /* Agents in the middle of a turn. What the quit dialog names, and never an attached shell. */
    working: number;
    /* Nodes waiting to be looked at: the ones that need you plus the ones that finished out of sight. */
    attention: number;
    /* The agents both counts are about, the longest wait first. */
    items?: AgentActivityItem[];
}

export interface Release {
    /* Without the `v` of the tag. */
    version: string;
    publishedAt: string;
    /* Markdown, with the closing Full Changelog line taken off. Empty when the release has no notes. */
    body: string;
    url: string;
    compareUrl: string | null;
}

export interface ReleaseNotesState {
    releases: Release[];
    /* When GitHub last answered, whether with a list or with "nothing changed". Null before the first answer. */
    fetchedAt: string | null;
    /* Why the last fetch failed. The releases of the fetch before it stay. */
    error: string | null;
}
