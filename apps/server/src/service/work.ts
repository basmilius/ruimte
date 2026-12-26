import { chatActivity, type AgentInfo, type AgentStatus, type ChatInfo, type MachineWork } from '@ruimte/contracts';

interface WorkFacts {
    /*
     * `launch` is a session a launch runs in, whose shell execs the command and so has no child to
     * count; `outlives` one that goes on when the daemon is replaced, here and for a chat.
     */
    sessions: readonly { pid: number; exited: boolean; agent?: AgentInfo | null; launch?: boolean; outlives?: boolean }[];
    chats: readonly (Pick<ChatInfo, 'status' | 'activeTurnId' | 'delegating' | 'background' | 'requests' | 'goal' | 'queue'> & { outlives?: boolean })[];
    /* How many processes have this pid as their parent; null where the process table cannot be read. */
    children: ((pid: number) => number) | null;
}

const IN_TURN: ReadonlySet<AgentStatus> = new Set(['running', 'needs-you']);

export function workOf(facts: WorkFacts): MachineWork {
    let terminals = 0;
    let agents = 0;
    const kept = { terminals: 0, agents: 0 };
    for (const session of facts.sessions) {
        if (session.exited) {
            continue;
        }
        if (session.agent?.live === true && IN_TURN.has(session.agent.status)) {
            agents += 1;
            kept.agents += session.outlives === true ? 1 : 0;
            continue;
        }
        // Without a process table a live shell may be running anything, so it counts as work.
        if (session.launch === true || facts.children === null || facts.children(session.pid) > 0) {
            terminals += 1;
            kept.terminals += session.outlives === true ? 1 : 0;
        }
    }
    for (const chat of facts.chats) {
        // A chat waiting on a person or on its subagents is mid-work too: an update would cut it off.
        if (['working', 'waiting', 'delegating'].includes(chatActivity(chat))) {
            agents += 1;
            kept.agents += chat.outlives === true ? 1 : 0;
        }
    }
    return { terminals, agents, ...(kept.terminals + kept.agents > 0 ? { kept } : {}) };
}

export function childCounter(processes: readonly { pid: number; ppid: number; path?: string | null }[]): (pid: number) => number {
    const byPid = new Map(processes.map((entry) => [entry.pid, entry]));
    // Git for Windows's `bin\bash.exe` only starts `usr\bin\bash.exe`, the real shell, so that one is not work and what it runs counts for the launcher.
    const isGitBashShell = (entry: { ppid: number; path?: string | null }): boolean =>
        /\\usr\\bin\\bash\.exe$/i.test(entry.path ?? '') && /\\bin\\bash\.exe$/i.test(byPid.get(entry.ppid)?.path ?? '');
    const counts = new Map<number, number>();
    for (const entry of processes) {
        if (isGitBashShell(entry)) {
            continue;
        }
        const parent = byPid.get(entry.ppid);
        const owner = parent !== undefined && isGitBashShell(parent) ? parent.ppid : entry.ppid;
        counts.set(owner, (counts.get(owner) ?? 0) + 1);
    }
    return (pid) => counts.get(pid) ?? 0;
}
