'use client';

import { Spinner } from '@adecore/ui';
import {
    AlarmClock,
    ArrowUp,
    Bot,
    ChevronDown,
    ChevronRight,
    Circle,
    CircleCheck,
    CirclePause,
    Eye,
    FileText,
    Hand,
    Laptop,
    MessageCircleQuestionMark,
    Pencil,
    Plus,
    Square,
    SquarePen,
    Terminal,
    type LucideIcon
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { ReactNode } from 'react';
import { EASE } from '../film/playback.ts';
import { type Cli, CliMark, StatusDot } from './canvas.tsx';
import { Button, IconButton, Typed } from './primitives.tsx';
import { RuimteMark } from './RuimteMark.tsx';

const TOOL_ICON = { read: Eye, edit: SquarePen, bash: Terminal } as const satisfies Record<string, LucideIcon>;
type Tool = keyof typeof TOOL_ICON | 'ruimte';

const TURN_WORDS = { working: 'Working', waiting: 'Waiting for you', done: 'Worked' } as const;

const FLOATING_CARD =
    '@container flex flex-col overflow-hidden rounded-2xl border border-border bg-[color-mix(in_srgb,var(--surface-raised)_92%,transparent)] shadow-float backdrop-blur-[14px]';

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

/* One thing that happened in a turn (`rows/Line.tsx`): what kind, the words on one baseline, and how it went at the right. */
function Line({
    icon,
    side,
    open = false,
    children
}: {
    readonly icon: ReactNode;
    readonly side?: ReactNode;
    readonly open?: boolean;
    readonly children: ReactNode;
}) {
    return (
        <div className="flex items-start gap-2 py-1 text-[13px] leading-[19px] text-text-muted">
            <span className="grid h-5 w-4 shrink-0 place-items-center">{icon}</span>
            <span className="flex min-w-0 grow items-baseline gap-2">{children}</span>
            {side !== undefined && <span className="flex h-5 shrink-0 items-center gap-2 tabular-nums">{side}</span>}
            <span className="grid h-5 shrink-0 place-items-center text-text-faint">
                <ChevronRight size={12} strokeWidth={1.75} className={open ? 'rotate-90' : ''} />
            </span>
        </div>
    );
}

interface ChangedLines {
    readonly added: number;
    readonly removed: number;
}

/** How many lines came and went, as `ChangedFilesRow.tsx` counts them. */
function LineCounts({ added, removed }: ChangedLines) {
    return (
        <span className="flex shrink-0 gap-1.5 tabular-nums">
            <span className="text-ansi-green">+{added}</span>
            <span className="text-ansi-red">-{removed}</span>
        </span>
    );
}

/**
 * A tool call on one line (`rows/WorkRows.tsx`), which its icon names. `live` is the call still running and `waiting`
 * the one that needs an approval. A tool of Ruimte's own says which one it is with `part`, such as Device.
 */
export function ToolRow({
    tool,
    part,
    detail,
    changed,
    live = false,
    waiting = false
}: {
    readonly tool: Tool;
    readonly part?: string;
    readonly detail: string;
    readonly changed?: ChangedLines;
    readonly live?: boolean;
    readonly waiting?: boolean;
}) {
    const active = live || waiting;
    const icon = waiting ? <Hand size={12} strokeWidth={1.75} className="text-status-needs-you" /> : <ToolIcon tool={tool} live={live} />;
    const side = waiting ? <span className="text-status-needs-you">waiting for you</span> : !live && changed && <LineCounts {...changed} />;

    return (
        <Line icon={icon} side={side}>
            {part !== undefined && (
                <>
                    <span className="shrink-0 font-medium text-text">Ruimte</span>
                    <span className={`shrink-0 ${active ? 'text-text' : ''}`}>{part}</span>
                </>
            )}
            <span className={`min-w-0 truncate font-mono ${active ? 'text-text' : ''}`}>{detail}</span>
        </Line>
    );
}

/**
 * Calls in a row as one line that counts them (`WorkGroupRow`), under the icon of the first. `running` is the one still
 * at work, and `children` are the calls once a person opened the line.
 */
export function ToolGroup({
    tool,
    summary,
    running,
    children
}: {
    readonly tool: Tool;
    readonly summary: string;
    readonly running?: string;
    readonly children?: ReactNode;
}) {
    const open = children !== undefined;

    return (
        <div>
            <Line icon={<ToolIcon tool={tool} live={running !== undefined} />} open={open}>
                <span className={running === undefined ? 'min-w-0 truncate' : 'shrink-0'}>{summary}</span>
                {running !== undefined && <span className="min-w-0 truncate font-mono text-text-muted/80">{running}</span>}
            </Line>
            {open && <div className="ml-[7px] border-l border-border pl-4">{children}</div>}
        </div>
    );
}

function ToolIcon({ tool, live }: { readonly tool: Tool; readonly live: boolean }) {
    if (live) {
        return <Spinner size={12} className="text-status-running" />;
    }

    if (tool === 'ruimte') {
        return <RuimteMark size={12} />;
    }

    const Icon = TOOL_ICON[tool];

    return <Icon size={12} strokeWidth={1.75} />;
}

/** The line of a task given to another agent (`rows/TaskRow.tsx`): its mark, what it is about, its model and how long it takes. */
export function TaskRow({
    cli,
    title,
    model,
    time,
    running
}: {
    readonly cli: Cli;
    readonly title: string;
    readonly model: string;
    readonly time: string;
    readonly running: boolean;
}) {
    return (
        <Line icon={running ? <Spinner size={12} className="text-status-running" /> : <CliMark cli={cli} size={12} />} side={time}>
            <span className="truncate font-medium text-text">{title}</span>
            <span className="shrink-0 text-text-muted/80">{model}</span>
        </Line>
    );
}

/** The files a settled turn changed (`rows/ChangedFilesRow.tsx`), closed. */
export function ChangedFiles({ paths, ...changed }: ChangedLines & { readonly paths: readonly string[] }) {
    const names = paths.map((path) => path.split('/').at(-1)).join(', ');

    return (
        <div className="flex items-start gap-2 rounded-lg border border-border px-3 py-2 text-[13px] leading-[19px] text-text-muted">
            <span className="grid h-5 w-4 shrink-0 place-items-center">
                <FileText size={12} strokeWidth={1.75} />
            </span>
            <span className="flex min-w-0 grow items-baseline gap-2">
                <span className="shrink-0 font-medium text-text">
                    {paths.length} {paths.length === 1 ? 'file' : 'files'} changed
                </span>
                <span className="min-w-0 truncate font-mono text-text-faint">{names}</span>
            </span>
            <LineCounts {...changed} />
            <span className="grid h-5 shrink-0 place-items-center text-text-faint">
                <ChevronRight size={12} strokeWidth={1.75} />
            </span>
        </div>
    );
}

/** What opened a turn nobody asked for, such as the tasks a sleeping chat waited on. */
export function WentOn({ children }: { readonly children: ReactNode }) {
    return (
        <div className="flex items-center gap-2 text-[13px] leading-[19px] text-text-muted">
            <span className="grid h-5 w-4 shrink-0 place-items-center">
                <Bot size={12} strokeWidth={1.75} />
            </span>
            {children}
        </div>
    );
}

/**
 * The header over the work of a turn (`rows/TurnHeader.tsx`), which waits on the person while `waiting`. A `done` turn
 * has its work folded behind it unless a person opened it; `counts` says what it did.
 */
export function TurnHeader({
    seconds,
    state,
    counts,
    open = false
}: {
    readonly seconds: number;
    readonly state: 'working' | 'waiting' | 'done';
    readonly open?: boolean;
    readonly counts?: string;
}) {
    const time = seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;

    return (
        <div className="flex items-center gap-2 border-b border-border pb-2 text-[13px] leading-[19px] whitespace-nowrap text-text tabular-nums">
            <span className="grid h-5 w-4 shrink-0 place-items-center">
                {state === 'working' && <Spinner size={12} className="text-status-running" />}
                {state === 'waiting' && <CirclePause size={14} strokeWidth={1.75} className="text-status-needs-you" />}
                {state === 'done' && <ChevronRight size={12} strokeWidth={1.75} className={`text-text-muted ${open ? 'rotate-90' : ''}`} />}
            </span>
            {TURN_WORDS[state]}, {time}
            {counts !== undefined && <span className="min-w-0 truncate text-text-muted/80">{counts}</span>}
        </div>
    );
}

/** The composer card and its controls row (`Composer.tsx`, `RunSettings.tsx`). */
export function Composer({
    draft,
    typing = false,
    working = false,
    cli = 'claude',
    model = 'Opus 5.6',
    home,
    prompt,
    menu
}: {
    readonly draft?: string;
    readonly typing?: boolean;

    /** Whether a turn runs, which puts Stop where Send is. */
    readonly working?: boolean;
    readonly cli?: Cli;
    readonly model?: string;

    /** The machine that keeps Home, for the prompt box of Home. That box offers no views, since it is in no project. */
    readonly home?: string;

    /** The list `composer/ComposerMenu.tsx` opens inside the card, above the draft, such as the slash commands. */
    readonly menu?: ReactNode;

    /** A question or approval of the chat, which takes the place of the draft and its controls in the card. */
    readonly prompt?: ReactNode;
}) {
    if (prompt) {
        return <div className={FLOATING_CARD}>{prompt}</div>;
    }

    return (
        <div className={FLOATING_CARD}>
            {menu}
            <div className="min-h-[45px] pt-[18px] pr-[14px] pb-[6px] pl-5 text-[14px] leading-[21px]">
                {draft ? (
                    <Typed shown text={draft} speed={typing ? 45 : 0} caret={typing} />
                ) : (
                    <span className="text-text-faint">
                        {home === undefined ? 'Ask anything' : 'Ask something or change Home'}, or <Kbd>/</Kbd> commands <Kbd>@</Kbd> files{' '}
                        {home === undefined && (
                            <>
                                <Kbd>#</Kbd> views{' '}
                            </>
                        )}
                        <Kbd>$</Kbd> skills
                    </span>
                )}
            </div>
            <div className="flex items-center gap-2 pt-3 pr-3.5 pb-3.5 pl-5">
                <span className="grid size-8 shrink-0 place-items-center rounded-full border border-border text-text-muted">
                    <Plus size={16} strokeWidth={1.75} />
                </span>
                <span className="flex h-8 items-center gap-2 rounded-full pr-3 pl-2.5 text-[13px] leading-[19px] whitespace-nowrap text-text-muted">
                    <CliMark cli={cli} />
                    <span className="flex items-center gap-1.5">
                        <span className="font-medium text-text">{model}</span> High
                    </span>
                    {/* Out in a narrow card, which has no room for it beside the send button. */}
                    <span className="hidden text-text-faint @min-[430px]:inline">·</span>
                    <span className="hidden items-center gap-2 @min-[430px]:flex">
                        <ContextRing fraction={0.41} /> 1M
                    </span>
                    <span className="text-text-faint">·</span>
                    <span className="flex items-center gap-1">
                        <Pencil size={12} strokeWidth={1.75} /> Edits
                    </span>
                    <ChevronDown size={12} strokeWidth={1.75} />
                </span>
                {home !== undefined && (
                    <span className="flex h-7 items-center gap-1.5 px-2 text-[13px] whitespace-nowrap text-text-muted">
                        <Laptop size={14} strokeWidth={1.75} />
                        <span className="hidden @min-[448px]:inline">{home}</span>
                        <ChevronDown size={12} strokeWidth={1.75} />
                    </span>
                )}
                <span className="grow" />
                <span className={`grid size-9 shrink-0 place-items-center rounded-full text-white ${working ? 'bg-status-error' : 'bg-accent'}`}>
                    {working ? <Square size={16} strokeWidth={1.75} /> : <ArrowUp size={16} strokeWidth={1.75} />}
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

/** `PromptCard.tsx` for an approval of Claude: the command in its box, then the answers. */
export function ApprovalCard({ command, cwd, pressed = false }: { readonly command: string; readonly cwd: string; readonly pressed?: boolean }) {
    return (
        <div className="flex flex-col gap-2 p-3">
            <div className="flex items-start gap-2">
                <Hand size={16} strokeWidth={1.75} className="mt-[3px] shrink-0 text-status-needs-you" />
                <h3 className="text-[14px] leading-[21px] font-semibold text-text">Run command</h3>
            </div>
            <div className="rounded-xl bg-surface-sunken p-3">
                <div className="mb-2 font-mono text-[13px] leading-[19px] text-text-muted">{cwd}</div>
                <div className="font-mono text-[13px] leading-5 text-text">{command}</div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
                <Button>Add a reason</Button>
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
