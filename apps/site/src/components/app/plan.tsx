'use client';

import { ChevronDown, Circle, CircleCheck, LoaderCircle } from 'lucide-react';

/** The `Plan 2/4 done` line and the bar under it, for a plan of four steps (`shell/PlanPanel.tsx`). */
export function PlanProgress({ done }: { readonly done: number }) {
    return (
        <>
            <div className="flex gap-3 text-[13px] text-text-muted tabular-nums">
                <span>Plan</span>
                <span>{done}/4 done</span>
            </div>
            <div className="mt-2 flex h-1.5 overflow-hidden rounded-full bg-surface-sunken">
                <span className="bg-status-idle transition-[width] duration-500 motion-reduce:transition-none" style={{ width: `${done * 25}%` }} />
            </div>
        </>
    );
}

/** The heading of a section of the plan, with how many of its four steps are done. */
export function PlanSectionHeading({ title, done }: { readonly title: string; readonly done: number }) {
    return (
        <div className="mx-1 flex items-center gap-1 px-2 py-1 text-[14px] font-medium">
            <ChevronDown size={14} className="mr-1 text-text-faint" />
            {title}
            <span className="ml-auto text-[13px] font-normal text-text-muted tabular-nums">{done}/4</span>
        </div>
    );
}

/** The mark and the title of one step: a check once done, a spinner while it is the one at work. */
export function PlanStep({ title, complete, active }: { readonly title: string; readonly complete: boolean; readonly active: boolean }) {
    const Icon = complete ? CircleCheck : active ? LoaderCircle : Circle;

    return (
        <>
            <span className="grid size-5 shrink-0 place-items-center">
                <Icon
                    size={14}
                    strokeWidth={1.75}
                    className={complete ? 'text-status-idle' : active ? 'animate-spin text-accent motion-reduce:animate-none' : 'text-text-faint'}
                />
            </span>
            <span className={`text-[14px] leading-[21px] ${complete ? 'text-text-muted' : 'text-text'}`}>{title}</span>
        </>
    );
}
