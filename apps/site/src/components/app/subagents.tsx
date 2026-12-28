import { Spinner } from '@adecore/ui';
import { ChevronRight, CircleCheck, Hand } from 'lucide-react';

export interface Subagent {
    readonly title: string;
    readonly state: 'running' | 'waiting' | 'done';
    readonly time: string;

    /** What it asks while it waits. */
    readonly asks?: string;
}

const FLOAT = 'border border-border bg-[color-mix(in_srgb,var(--surface-raised)_88%,transparent)] shadow-float backdrop-blur-[14px]';

/** How an agent stands, in one mark (`chat/agents/AgentStateMark.tsx`). */
export function AgentStateMark({ state }: { readonly state: Subagent['state'] }) {
    if (state === 'running') {
        return <Spinner size={14} className="shrink-0 text-status-running" />;
    }

    const Icon = state === 'waiting' ? Hand : CircleCheck;

    return <Icon size={14} strokeWidth={1.75} className={`shrink-0 ${state === 'waiting' ? 'text-status-needs-you' : 'text-status-idle'}`} />;
}

/** The pill over the composer that says how far the sub-agents of a chat are (`chat/agents/AgentTreePill.tsx`). */
export function SubagentPill({ agents }: { readonly agents: readonly Subagent[] }) {
    const done = agents.filter(({ state }) => state === 'done').length;
    const waiting = agents.filter(({ state }) => state === 'waiting').length;
    const settled = done === agents.length;
    const label = settled ? `${agents.length} sub-agents` : `${done} of ${agents.length} sub-agents done${waiting > 0 ? `, ${waiting} needs you` : ''}`;

    return (
        <span className={`inline-flex h-[30px] items-center gap-1.5 rounded-full px-3 text-[13px] leading-[19px] text-text-muted tabular-nums ${FLOAT}`}>
            <AgentStateMark state={settled ? 'done' : waiting > 0 ? 'waiting' : 'running'} />
            {label}
        </span>
    );
}

/** The list the pill opens (`chat/agents/AgentTreeRows.tsx`): the agents still at work, and the finished ones in one line. */
export function SubagentList({ agents }: { readonly agents: readonly Subagent[] }) {
    const finished = agents.filter(({ state }) => state === 'done').length;

    return (
        <div className={`w-80 rounded-[10px] p-1 ${FLOAT}`}>
            {agents
                .filter(({ state }) => state !== 'done')
                .map(({ title, state, time, asks }) => (
                    <div key={title} className="flex min-h-9 items-center gap-2.5 rounded-md px-2.5 py-1.5">
                        <AgentStateMark state={state} />
                        <span className="flex min-w-0 grow flex-col">
                            <span className="truncate text-[14px] leading-[21px] text-text">{title}</span>
                            {asks !== undefined && <span className="truncate text-[13px] leading-[19px] text-text-muted">{asks}</span>}
                        </span>
                        <span className="shrink-0 text-[13px] text-text-faint tabular-nums">{time}</span>
                    </div>
                ))}
            {finished > 0 && (
                <div className="flex min-h-9 items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] leading-[19px] text-text-muted">
                    <ChevronRight size={14} strokeWidth={1.75} className="shrink-0 text-text-faint" />
                    {finished} finished
                </div>
            )}
        </div>
    );
}
