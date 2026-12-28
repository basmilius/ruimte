'use client';

import { Meter, SectionLabel, Spinner } from '@adecore/ui';
import {
    Calendar,
    CalendarClock,
    ChartNoAxesColumn,
    ChevronDown,
    ChevronLeft,
    ChevronRight,
    CircleCheck,
    ExternalLink,
    FolderOpen,
    Gauge,
    GitPullRequest,
    Hand,
    House,
    Laptop,
    MessageSquarePlus,
    Monitor,
    MonitorSmartphone,
    Rocket,
    Search,
    Server,
    Settings,
    type LucideIcon
} from 'lucide-react';
import type { ReactNode } from 'react';
import { type Cli, CliMark } from '../../app/canvas.tsx';
import { Composer, QuestionCard } from '../../app/chat.tsx';
import { IconButton, ProjectGlyph, TrafficLights } from '../../app/primitives.tsx';
import { type ProjectKey, PROJECTS } from '../../app/projects.ts';
import { useNarrow } from '../../film/narrow.ts';
import { Stage } from '../../film/Stage.tsx';
import { Wordmark } from '../../Wordmark.tsx';

const WIDTH = 1240;
const HEIGHT = 1000;

/* Wide enough for one column and the rail, as a window this narrow shows Home. */
const NARROW_WIDTH = 492;

/* `clamp(296px, 24%, 328px)` of `Pager.tsx` in a window this wide. */
const OWN_WIDTH = 296;

const ROW = 'flex h-8 w-full min-w-0 items-center gap-2 px-2 text-[14px] leading-[21px] text-text-muted';

/* `Pager.tsx`: what is under the prompt box has faded out where the box begins. */
const FADE = 'mask-[linear-gradient(black_calc(100%-200px),transparent_calc(100%-128px))]';

const CHOICES = [{ label: 'Keep for 30 days' }, { label: 'Clear on sign-out' }] as const;

interface AgentRow {
    readonly project: ProjectKey;
    readonly cli: Cli;
    readonly title: string;
    readonly time: string;
}

const WORKING: readonly AgentRow[] = [
    { project: 'web', cli: 'claude', title: 'Checkout speed', time: '6m' },
    { project: 'api', cli: 'codex', title: 'Search index', time: '2m' }
];

const FINISHED: readonly AgentRow[] = [{ project: 'mobile', cli: 'claude', title: 'Offline cart', time: '24m' }];

const RECENT: readonly { readonly project: ProjectKey; readonly where: string; readonly time: string }[] = [
    { project: 'web', where: 'MacBook Pro', time: '1m' },
    { project: 'api', where: 'studio', time: '2h' },
    { project: 'mobile', where: 'MacBook Pro · closed', time: '1d' }
];

/* `MachineRow` in `OwnWays.tsx`: the hint of `linkHint` and the dot of `linkDot`. */
const MACHINES: readonly { readonly name: string; readonly icon: LucideIcon; readonly hint?: string; readonly dot: string }[] = [
    { name: 'MacBook Pro', icon: Laptop, dot: 'bg-status-idle' },
    { name: 'studio', icon: Monitor, dot: 'bg-status-idle' },
    { name: 'build-box', icon: Server, hint: 'Not connected', dot: 'bg-text-faint' }
];

const WAYS: readonly { readonly label: string; readonly icon: LucideIcon }[] = [
    { label: 'Open folder', icon: FolderOpen },
    { label: 'New chat', icon: MessageSquarePlus },
    { label: 'Connect machine', icon: MonitorSmartphone }
];

const MERGED = [
    { day: 'Mon', count: 4 },
    { day: 'Tue', count: 7 },
    { day: 'Wed', count: 3 },
    { day: 'Thu', count: 9 },
    { day: 'Fri', count: 5 }
] as const;

const REVIEWS = [
    { project: 'acme-web', title: 'Split the payment form' },
    { project: 'shop-api', title: 'Cache the search index' },
    { project: 'mobile', title: 'Retry a failed sync' }
] as const;

const LIMITS = [
    { label: 'This session', used: 18 },
    { label: 'This week', used: 62 }
] as const;

const AFTERNOON = [
    { at: '13:00', title: 'Go over the release notes' },
    { at: '14:00', title: 'Release acme-web' },
    { at: '15:30', title: 'Try the offline cart' }
] as const;

/** Home in the desktop app (`shell/HomeFrame.tsx`): Ruimte's own column, the two an agent wrote and the prompt box. */
export function HomeWindow() {
    return (
        <Stage
            width={WIDTH}
            height={HEIGHT}
            crop={{ x: 0, y: 0, w: NARROW_WIDTH, h: HEIGHT }}
            label="Home. The first column shows the question of the chat Saved carts under Needs you, with two choices and an Answer button, then Working, Finished, Recent projects, Machines and Start. The other two columns are a page a routine wrote at 08:00, with cards for the release of today, the reviews to do, the room in your plan and the plan for the afternoon. The prompt box at the bottom reads Ask something or change Home."
        >
            <Scene />
        </Stage>
    );
}

function Scene() {
    const narrow = useNarrow();

    return (
        <div
            className="absolute inset-y-0 left-0 flex overflow-hidden rounded-[12px] border border-white/10 bg-[color-mix(in_srgb,var(--surface)_70%,var(--surface-sunken))] text-[14px] text-text shadow-[0_40px_120px_-20px_rgb(0_0_0/0.8)]"
            style={{ width: narrow ? NARROW_WIDTH : WIDTH }}
        >
            <div className="flex min-w-0 grow flex-col">
                <TopRow bars={narrow} />
                <div className="relative flex min-h-0 grow">
                    <div className={`shrink-0 overflow-hidden px-3 pt-2 ${narrow ? `w-full ${FADE}` : ''}`} style={narrow ? undefined : { width: OWN_WIDTH }}>
                        <OwnColumn />
                    </div>
                    {!narrow && (
                        <div className="min-w-0 grow overflow-hidden rounded-tl-xl border-t border-l border-border bg-surface">
                            <div className={`h-full overflow-hidden px-6 pt-5 ${FADE}`}>
                                <AgentPage />
                            </div>
                        </div>
                    )}
                    <div className="absolute bottom-4" style={narrow ? { left: 16, right: 16 } : { left: OWN_WIDTH + 24, right: 24 }}>
                        <div className="mx-auto max-w-[680px]">
                            <Composer home="MacBook Pro" />
                        </div>
                    </div>
                </div>
            </div>
            <nav className="flex w-12 shrink-0 flex-col items-center gap-1 pt-[7px] pb-2">
                <IconButton icon={Search} />
                <span className="grow" />
                <span className="my-1 h-px w-5 shrink-0 bg-border" />
                <IconButton icon={ChartNoAxesColumn} />
                <IconButton icon={Settings} />
            </nav>
        </div>
    );
}

/* `bars` are the columns as `PagerBars.tsx` draws them where not all three fit. */
function TopRow({ bars }: { readonly bars: boolean }) {
    return (
        <div className="relative flex h-[47px] shrink-0 items-center gap-4 pl-[86px]">
            <TrafficLights className="absolute top-[18px] left-[17px]" />
            <Wordmark className="h-auto w-[68px] shrink-0 text-text" />
            <span className="flex grow basis-0 items-center gap-2 text-[14px] font-medium text-text">
                <House size={16} strokeWidth={1.75} className="text-text-muted" />
                Home
                <ChevronDown size={14} strokeWidth={1.75} className="text-text-muted" />
            </span>
            {bars && (
                <span className="flex shrink-0 items-center gap-2.5">
                    <span className="flex h-5 items-center gap-1 rounded-full bg-status-needs-you px-1.5 text-[13px] font-medium text-bg tabular-nums">
                        <Hand size={12} strokeWidth={1.75} />2
                    </span>
                    <span className="h-[5px] w-5 rounded-full bg-text/20" />
                    <span className="h-[5px] w-5 rounded-full bg-text/20" />
                </span>
            )}
            <span className="grow basis-0" />
        </div>
    );
}

function OwnColumn() {
    return (
        <div className="flex min-w-0 flex-col gap-3">
            <NeedsYou />
            <Section label="Working" count={WORKING.length}>
                {WORKING.map((row) => (
                    <Agent key={row.title} row={row}>
                        <Spinner size={12} className="text-status-running" />
                    </Agent>
                ))}
            </Section>
            <Section label="Finished" count={FINISHED.length}>
                {FINISHED.map((row) => (
                    <Agent key={row.title} row={row}>
                        <CircleCheck size={12} strokeWidth={1.75} className="text-status-idle" />
                    </Agent>
                ))}
            </Section>
            <Section label="Recent projects">
                {RECENT.map(({ project, where, time }) => (
                    <div key={project} className={ROW}>
                        <ProjectGlyph {...PROJECTS[project]} />
                        <span className="shrink-0">{PROJECTS[project].name}</span>
                        <span className="grow" />
                        <span className="min-w-0 truncate text-text-faint">{where}</span>
                        <Time>{time}</Time>
                    </div>
                ))}
            </Section>
            <Section label="Machines">
                {MACHINES.map(({ name, icon: Icon, hint, dot }) => (
                    <div key={name} className={ROW}>
                        <Slot>
                            <Icon size={14} strokeWidth={1.75} />
                        </Slot>
                        {name}
                        <span className="grow" />
                        {hint !== undefined && <span className="text-[13px] text-text-faint">{hint}</span>}
                        <span className={`size-1.5 shrink-0 rounded-full ${dot}`} />
                    </div>
                ))}
            </Section>
            <Section label="Start">
                {WAYS.map(({ label, icon: Icon }) => (
                    <div key={label} className={ROW}>
                        <Slot>
                            <Icon size={14} strokeWidth={1.75} />
                        </Slot>
                        {label}
                    </div>
                ))}
            </Section>
        </div>
    );
}

/* `home/NeedsYou.tsx`: the first of two that wait, with the edge of the other under it. */
function NeedsYou() {
    return (
        <section className="flex min-w-0 flex-col gap-1">
            <div className="flex h-8 items-center gap-1.5 px-2 text-[13px] font-medium text-status-needs-you">
                <Hand size={14} strokeWidth={1.75} />
                Needs you
                <span className="grow" />
                <span className="flex items-center font-normal text-text-muted">
                    <span className="grid size-7 place-items-center opacity-40">
                        <ChevronLeft size={14} strokeWidth={1.75} />
                    </span>
                    <span className="px-1 tabular-nums">1 of 2</span>
                    <IconButton icon={ChevronRight} size="sm" />
                </span>
            </div>
            <div className="relative z-1 overflow-hidden rounded-xl border border-status-needs-you/50 bg-surface">
                <div className="flex min-w-0 items-center gap-2 px-3 pt-2.5">
                    <ProjectGlyph {...PROJECTS.web} />
                    <Slot>
                        <CliMark cli="claude" />
                    </Slot>
                    <span className="min-w-0 truncate">Saved carts</span>
                    <span className="grow" />
                    <span className="text-[13px] text-status-needs-you tabular-nums">3m</span>
                    <IconButton icon={ExternalLink} size="sm" />
                </div>
                <QuestionCard question="How long should a saved cart stay?" choices={CHOICES} picked={false} pressed={false} />
            </div>
            <div className="mx-1.5 -mt-1 h-2 rounded-b-xl border border-t-0 border-status-needs-you/30 bg-surface" />
        </section>
    );
}

function Section({ label, count, children }: { readonly label: string; readonly count?: number; readonly children: ReactNode }) {
    return (
        <section className="flex min-w-0 flex-col">
            <SectionLabel className="flex h-8 items-center gap-1.5 px-2">
                {label}
                {count !== undefined && <span className="tabular-nums">{count}</span>}
                <span className="grow" />
                <ChevronDown size={12} strokeWidth={1.75} />
            </SectionLabel>
            {children}
        </section>
    );
}

function Agent({ row: { project, cli, title, time }, children }: { readonly row: AgentRow; readonly children: ReactNode }) {
    return (
        <div className={ROW}>
            <ProjectGlyph {...PROJECTS[project]} />
            <Slot>
                <CliMark cli={cli} />
            </Slot>
            <span className="min-w-0 truncate">{title}</span>
            <span className="grow" />
            <Time>{time}</Time>
            {children}
        </div>
    );
}

function Slot({ children }: { readonly children: ReactNode }) {
    return <span className="grid size-4 shrink-0 place-items-center text-text-muted">{children}</span>;
}

function Time({ children }: { readonly children: string }) {
    return <span className="shrink-0 text-[13px] text-text-faint tabular-nums">{children}</span>;
}

/* What the agent wrote: a heading, a card over both columns, then a card in each. */
function AgentPage() {
    return (
        <div className="flex flex-col gap-4">
            <header className="flex flex-col gap-1">
                <span className="flex items-center gap-1.5 text-[13px] leading-[19px] text-text-muted">
                    <CalendarClock size={12} strokeWidth={1.75} />
                    Morning overview, 08:00
                </span>
                <span className="text-[17px] leading-[23px] font-semibold">Saved carts can ship today, once one check passes</span>
            </header>
            <HomeCard
                icon={Rocket}
                tone="text-status-running"
                title="acme-web ships saved carts today"
                note="until 14:00"
                detail="Two changes wait for you before the release can go out."
            >
                <div className="grid grid-cols-3 divide-x divide-border-soft border-y border-border-soft">
                    <Stat label="Open changes" value="2" />
                    <Stat label="Failing checks" value="1" />
                    <Stat label="Issues left" value="5" />
                </div>
                <MergedChart />
            </HomeCard>
            <div className="grid grid-cols-2 items-start gap-4">
                <div className="flex min-w-0 flex-col gap-4">
                    <HomeCard icon={GitPullRequest} tone="text-status-needs-you" title="Reviews to do" note="3">
                        <div className="grid grid-cols-3 divide-x divide-border-soft">
                            {REVIEWS.map(({ project, title }) => (
                                <div key={project} className="flex flex-col gap-0.5 px-3.5 py-2">
                                    <span className="text-[12px] leading-[19px] text-text-muted">{project}</span>
                                    <span className="leading-[21px] font-medium">{title}</span>
                                </div>
                            ))}
                        </div>
                    </HomeCard>
                    <HomeCard icon={Gauge} tone="text-status-idle" title="Room in your plan">
                        <div className="flex flex-col gap-3 px-3.5 pt-1 pb-3">
                            {LIMITS.map(({ label, used }) => (
                                <div key={label} className="flex flex-col gap-2">
                                    <span className="flex justify-between">
                                        {label}
                                        <span className="text-text-muted tabular-nums">{used}%</span>
                                    </span>
                                    <Meter value={used} max={100} label={label} />
                                </div>
                            ))}
                        </div>
                    </HomeCard>
                </div>
                <HomeCard icon={Calendar} tone="text-text-muted" title="Plan for this afternoon" detail="Three blocks, the release first.">
                    <div className="flex flex-col gap-1.5 px-3.5 pt-1 pb-3">
                        {AFTERNOON.map(({ at, title }) => (
                            <div key={at} className="flex items-center gap-3">
                                <span className="w-10 shrink-0 text-text-muted tabular-nums">{at}</span>
                                <span className="size-2 shrink-0 rounded-full bg-text-faint" />
                                <span className="min-w-0 truncate">{title}</span>
                            </div>
                        ))}
                    </div>
                </HomeCard>
            </div>
        </div>
    );
}

/* `HomeCardView.tsx`, a `Card` that folds. */
function HomeCard({
    icon: Icon,
    tone,
    title,
    note,
    detail,
    children
}: {
    readonly icon: LucideIcon;
    readonly tone: string;
    readonly title: string;
    readonly note?: string;
    readonly detail?: string;
    readonly children: ReactNode;
}) {
    return (
        <section className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-surface-raised pb-1">
            <header className="flex h-11 shrink-0 items-center gap-2 px-4">
                <Icon size={16} strokeWidth={1.75} className={`shrink-0 ${tone}`} />
                <span className="min-w-0 truncate font-medium">{title}</span>
                <span className="grow" />
                {note !== undefined && <span className="text-[13px] text-text-muted tabular-nums">{note}</span>}
                <ChevronDown size={14} strokeWidth={1.75} className="ml-1 shrink-0 text-text-muted" />
            </header>
            {detail !== undefined && <p className="px-4 pb-2 text-[13px] leading-[19px] text-text-muted">{detail}</p>}
            {children}
        </section>
    );
}

function Stat({ label, value }: { readonly label: string; readonly value: string }) {
    return (
        <div className="flex flex-col gap-0.5 px-3.5 py-2">
            <span className="text-[12px] leading-[19px] text-text-muted">{label}</span>
            <span className="text-[17px] leading-[23px] font-semibold tabular-nums">{value}</span>
        </div>
    );
}

/* The changes merged per day, on an axis up to 10. */
function MergedChart() {
    return (
        <div className="relative mx-4 mt-4 mb-2 h-[150px] text-[12px] leading-4 text-text-faint">
            {[10, 5, 0].map((value) => (
                <div key={value} className="absolute inset-x-0 flex h-4 items-center gap-2" style={{ top: (10 - value) * 11.4 }}>
                    <span className="w-5 text-right tabular-nums">{value}</span>
                    <span className="h-px grow bg-border-soft" />
                </div>
            ))}
            <div className="absolute inset-y-0 right-0 left-7 grid grid-cols-5">
                {MERGED.map(({ day, count }) => (
                    <div key={day} className="flex flex-col items-center">
                        <span className="flex h-[122px] w-[78%] flex-col justify-end">
                            <span className="rounded-t-[3px] bg-accent" style={{ height: count * 11.4 }} />
                        </span>
                        <span className="pt-2">{day}</span>
                    </div>
                ))}
            </div>
        </div>
    );
}
