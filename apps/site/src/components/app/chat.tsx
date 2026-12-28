'use client';

import { Spinner } from '@adecore/ui';
import {
    AlarmClock,
    ArrowUp,
    ChevronDown,
    ChevronRight,
    Circle,
    CircleCheck,
    CirclePause,
    Eye,
    Hand,
    MessageCircleQuestionMark,
    Pencil,
    Plus,
    SquarePen,
    Terminal,
    type LucideIcon
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { ReactNode } from 'react';
import { EASE } from '../film/playback.ts';
import { ClaudeMark, StatusDot } from './canvas.tsx';
import { Button, IconButton, Typed } from './primitives.tsx';

const TOOL_ICON = { read: Eye, edit: SquarePen, bash: Terminal } as const satisfies Record<string, LucideIcon>;

const TURN_WORDS = { working: 'Working', waiting: 'Waiting for you', done: 'Worked' } as const;

const FLOATING_CARD =
    'flex flex-col overflow-hidden rounded-2xl border border-border bg-[color-mix(in_srgb,var(--surface-raised)_92%,transparent)] shadow-float backdrop-blur-[14px]';

/** `rows/MessageRows.tsx`: the person's message, right-aligned on the active surface. */
export function UserBubble({ children }: { readonly children: ReactNode }) {
    return (
        <div className="flex flex-col items-end">
            <div className="max-w-[80%] rounded-2xl bg-surface-active px-3.5 py-2.5 text-[14px] leading-[21px] text-text">{children}</div>
        </div>
    );
}

/** A reply streams in whole words, without a bubble. */
export function AssistantText({ text, shown, className = '' }: { readonly text: string; readonly shown: boolean; readonly className?: string }) {
    if (!shown) {
        return null;
    }
    return (
        <div className={`text-[14px] leading-[21px] text-text ${className}`}>
            <Typed shown={shown} text={text} words speed={22} />
        </div>
    );
}

/** A tool call on one line (`rows/Line.tsx` and `rows/WorkRows.tsx`); `live` is the call still running. */
export function ToolRow({
    tool,
    label,
    detail,
    live = false
}: {
    readonly tool: keyof typeof TOOL_ICON;
    readonly label: string;
    readonly detail: string;
    readonly live?: boolean;
}) {
    const Icon = TOOL_ICON[tool];
    return (
        <div className="flex h-7 items-center gap-2 text-[13px] leading-[19px] text-text-muted">
            <span className="grid h-5 w-4 shrink-0 place-items-center">
                {live ? <Spinner size={12} className="text-status-running" /> : <Icon size={12} strokeWidth={1.75} />}
            </span>
            <span className={live ? 'shrink-0 text-text' : 'shrink-0'}>{label}</span>
            <span className={`truncate font-mono ${live ? 'text-text' : ''}`}>{detail}</span>
            <span className="grow" />
            <ChevronRight size={12} strokeWidth={1.75} className="shrink-0 text-text-faint" />
        </div>
    );
}

/** The header over the work of a turn (`rows/TurnHeader.tsx`), which waits on the person while `waiting`. */
export function TurnHeader({ seconds, state }: { readonly seconds: number; readonly state: 'working' | 'waiting' | 'done' }) {
    const time = seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;

    return (
        <div className="flex items-center gap-2 border-b border-border pb-2 text-[13px] leading-[19px] text-text">
            <span className="grid h-5 w-4 shrink-0 place-items-center">
                {state === 'working' && <Spinner size={12} className="text-status-running" />}
                {state === 'waiting' && <CirclePause size={14} strokeWidth={1.75} className="text-status-needs-you" />}
                {state === 'done' && <ChevronRight size={12} strokeWidth={1.75} className="rotate-90 text-text-muted" />}
            </span>
            <span className="tabular-nums">
                {TURN_WORDS[state]}, {time}
            </span>
        </div>
    );
}

/** The composer card and its controls row (`Composer.tsx`, `RunSettings.tsx`). */
export function Composer({
    draft,
    typing = false,
    prompt,
    menu
}: {
    readonly draft?: string;
    readonly typing?: boolean;
    /** The list `composer/ComposerMenu.tsx` opens inside the card, above the draft, such as the slash commands. */
    readonly menu?: ReactNode;
    /** A question or approval of the chat, which `PromptComposer.tsx` shows inside the composer card, above the draft. */
    readonly prompt?: ReactNode;
}) {
    return (
        <div className={FLOATING_CARD}>
            {prompt && <div className="border-b border-dashed border-border">{prompt}</div>}
            {menu}
            <div className="min-h-[45px] pt-[18px] pr-[14px] pb-[6px] pl-5 text-[14px] leading-[21px]">
                {draft ? (
                    <Typed shown text={draft} speed={typing ? 45 : 0} caret={typing} />
                ) : (
                    <span className="text-text-faint">
                        Ask anything, or <Kbd>/</Kbd> commands <Kbd>@</Kbd> files <Kbd>#</Kbd> views <Kbd>$</Kbd> skills
                    </span>
                )}
            </div>
            <div className="flex items-center gap-2 pt-3 pr-3.5 pb-3.5 pl-5">
                <span className="grid size-8 place-items-center rounded-full border border-border text-text-muted">
                    <Plus size={16} strokeWidth={1.75} />
                </span>
                <span className="flex h-8 items-center gap-2 rounded-full pr-3 pl-2.5 text-[13px] leading-[19px] text-text-muted">
                    <ClaudeMark />
                    <span className="flex items-center gap-1.5">
                        <span className="font-medium text-text">Opus 5.5</span> High
                    </span>
                    <span className="text-text-faint">·</span>
                    <span className="flex items-center gap-2">
                        <ContextRing fraction={0.41} /> 1M
                    </span>
                    <span className="text-text-faint">·</span>
                    <span className="flex items-center gap-1">
                        <Pencil size={12} strokeWidth={1.75} /> Edits
                    </span>
                    <ChevronDown size={12} strokeWidth={1.75} />
                </span>
                <span className="grow" />
                <span className="flex h-9 items-center gap-0.5 rounded-full bg-surface-hover">
                    <span className="grid size-9 place-items-center rounded-full bg-accent text-white">
                        <ArrowUp size={16} strokeWidth={1.75} />
                    </span>
                </span>
            </div>
        </div>
    );
}

/** `ContextRing` in `RunSettings.tsx`: how full the context window is. */
function ContextRing({ fraction }: { readonly fraction: number }) {
    const circumference = 2 * Math.PI * 5;

    return (
        <svg width="14" height="14" viewBox="0 0 14 14" className="shrink-0 text-text" aria-hidden="true">
            <circle cx="7" cy="7" r="5" fill="none" strokeWidth="2" className="stroke-border" />
            <circle
                cx="7"
                cy="7"
                r="5"
                fill="none"
                strokeWidth="2"
                stroke="currentColor"
                strokeDasharray={circumference}
                strokeDashoffset={circumference * (1 - fraction)}
                transform="rotate(-90 7 7)"
            />
        </svg>
    );
}

function Kbd({ children }: { readonly children: ReactNode }) {
    return <span className="rounded-[5px] bg-surface-active px-1.5 font-mono text-[13px] leading-5 text-text-muted">{children}</span>;
}

/** `PromptCard.tsx` for an approval: the command in its box, then Deny and the inverse Allow. */
export function ApprovalCard({ command, cwd, pressed = false }: { readonly command: string; readonly cwd: string; readonly pressed?: boolean }) {
    return (
        <div className="flex flex-col gap-2 p-3">
            <div className="flex items-start gap-2">
                <Hand size={16} strokeWidth={1.75} className="mt-[3px] shrink-0 text-status-needs-you" />
                <h3 className="text-[14px] leading-[21px] font-semibold text-text">Run command</h3>
            </div>
            <div className="rounded-xl bg-surface-sunken p-3">
                <div className="font-mono text-[13px] leading-[19px] text-text-muted">{cwd}</div>
                <div className="font-mono text-[13px] leading-5 text-text">{command}</div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
                <span className="ml-auto" />
                <Button>Always allow</Button>
                <Button>Deny</Button>
                <Button variant="inverse" className={pressed ? 'scale-[0.96]' : ''}>
                    <CircleCheck size={16} strokeWidth={1.75} /> Allow
                </Button>
            </div>
        </div>
    );
}

/**
 * `PromptCard`, `QuestionBody` and `QuestionActions` of `@adecore/agents-react` (`chat/prompts/ui`): the heading, a row
 * per choice, the free answer, then Answer. `picked` selects the first choice.
 */
export function QuestionCard({
    question,
    choices,
    picked,
    pressed
}: {
    readonly question: string;
    readonly choices: readonly { readonly label: string; readonly detail?: string }[];
    readonly picked: boolean;
    readonly pressed: boolean;
}) {
    return (
        <div className="flex flex-col gap-2 p-3">
            <div className="flex items-start gap-2">
                <MessageCircleQuestionMark size={16} strokeWidth={1.75} className="mt-[3px] shrink-0 text-status-needs-you" />
                <h3 className="text-[14px] leading-[21px] font-semibold text-text">{question}</h3>
            </div>
            <div className="flex flex-col gap-2">
                {choices.map(({ label, detail }, i) => {
                    const selected = picked && i === 0;
                    const Mark = selected ? CircleCheck : Circle;

                    return (
                        <div
                            key={label}
                            className={`flex min-h-9 items-start gap-2 rounded-lg border px-3 py-2 ${selected ? 'border-accent bg-accent-soft' : 'border-border bg-surface-hover'}`}
                        >
                            <Mark size={16} strokeWidth={1.75} className="mt-0.5 shrink-0 text-text-muted" />
                            <span className="flex flex-wrap items-baseline gap-x-2 text-[14px] text-text">
                                {label}
                                {detail && <span className="text-text-muted">{detail}</span>}
                            </span>
                        </div>
                    );
                })}
                <div className="flex min-h-9 items-start gap-2 rounded-lg border border-border bg-surface-hover px-3 py-2 text-[14px]">
                    <Circle size={16} strokeWidth={1.75} className="mt-0.5 shrink-0" />
                    <span className="text-text-muted">Something else…</span>
                </div>
            </div>
            <div className="flex justify-end">
                <Button variant="inverse" className={pressed ? 'scale-[0.96]' : ''}>
                    Answer <ArrowUp size={16} strokeWidth={1.75} />
                </Button>
            </div>
        </div>
    );
}

/** A `PromptStack` that rises over the dock while `shown`, `width` pixels wide at most. */
export function PromptDrawer({
    shown,
    width,
    inset,
    children
}: {
    readonly shown: boolean;
    readonly width: number;
    /** The Tailwind side padding of the strip it sits in. */
    readonly inset: 'px-4' | 'px-6';
    readonly children: ReactNode;
}) {
    return (
        <AnimatePresence>
            {shown && (
                <motion.div
                    key="stack"
                    className={`absolute inset-x-0 bottom-16 flex justify-center ${inset}`}
                    initial={{ opacity: 0, y: 16 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 10 }}
                    transition={{ duration: 0.4, ease: EASE }}
                >
                    <div className="w-full" style={{ maxWidth: width }}>
                        {children}
                    </div>
                </motion.div>
            )}
        </AnimatePresence>
    );
}

/** The stack of what waits on the person, above the dock (`PromptStack.tsx`). */
export function PromptStack({
    title,
    meta,
    children
}: {
    readonly title: string;
    /** The CLI, the surface and the time it asked, as `Claude · chat · 12:05`. */
    readonly meta: string;
    readonly children: ReactNode;
}) {
    return (
        <div className={FLOATING_CARD}>
            <div className="flex items-center gap-2 border-b border-dashed border-border px-3 py-1.5 text-[13px] leading-[19px] text-text-muted">
                <StatusDot status="needs-you" />
                <span className="font-medium text-text">{title}</span>
                <span>{meta}</span>
                <span className="grow" />
                <IconButton icon={AlarmClock} size="xs" />
                <IconButton icon={ChevronDown} size="xs" />
            </div>
            {children}
        </div>
    );
}
