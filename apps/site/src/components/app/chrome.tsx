'use client';

import {
    ChartNoAxesColumn,
    ChevronDown,
    CircleCheck,
    Folder,
    GitBranch,
    Clock,
    Database,
    LayoutTemplate,
    ListChecks,
    LockOpen,
    Maximize,
    Minus,
    PanelLeftClose,
    Package,
    Play,
    Plus,
    Search,
    Settings,
    TabletSmartphone,
    Video,
    Laptop,
    X,
    type LucideIcon
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { CSSProperties, ReactNode } from 'react';
import { AppIcon } from '../AppIcon.tsx';
import { EASE } from '../film/playback.ts';
import { type AgentStatus, ClaudeMark, StatusDot } from './canvas.tsx';
import { Button, IconButton, ProjectGlyph, Separator, TrafficLights } from './primitives.tsx';

export interface SidebarRow {
    readonly id: string;
    readonly name: string;
    /** A Lucide glyph, or the Claude mark for a chat or terminal that runs it. */
    readonly icon: LucideIcon | 'claude';
    /** A node listed under its expanded canvas. */
    readonly nested?: boolean;
    readonly status?: AgentStatus;
    readonly done?: boolean;
    readonly selected?: boolean;
    /** Open in another cell of the grid. */
    readonly beside?: boolean;
    /** The view a node row stands on, in the faint text after its name, as a Needs you row shows it (`NodeRow` in `SidebarListRows.tsx`). */
    readonly view?: string;
}

export function RowIcon({ icon: Icon }: { readonly icon: SidebarRow['icon'] }) {
    return <span className="grid size-4 shrink-0 place-items-center">{Icon === 'claude' ? <ClaudeMark /> : <Icon size={14} strokeWidth={1.75} />}</span>;
}

function Row({ row }: { readonly row: SidebarRow }) {
    const tone = row.selected ? 'bg-surface-active text-text' : row.beside ? 'text-text' : 'text-text-muted';
    return (
        <motion.div
            layout="position"
            className={`flex h-8 w-full items-center gap-2 rounded-md px-2 text-[14px] leading-[21px] transition-colors duration-200 ${row.nested ? 'pl-6' : 'font-medium'} ${tone}`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3, ease: EASE }}
        >
            <RowIcon icon={row.icon} />
            <span className="min-w-0 truncate">{row.name}</span>
            {row.view && <span className="min-w-0 shrink truncate text-[13px] font-normal text-text-faint">{row.view}</span>}
            <span className="grow" />
            {row.done && <CircleCheck size={12} strokeWidth={1.75} className="text-status-idle" />}
            {row.status && <StatusDot status={row.status} />}
        </motion.div>
    );
}

const GLOW_ORBITS = [
    { size: 130, alpha: 0.05 },
    { size: 230, alpha: 0.035 },
    { size: 340, alpha: 0.025 }
] as const;

function atTop(size: number): CSSProperties {
    return { width: size, height: size, margin: `-${size / 2}px 0 0 -${size / 2}px` };
}

/** `SidebarGlow` in `sidebar/Sidebar.tsx`. */
function SidebarGlow() {
    return (
        <div aria-hidden className="sidebar-glow">
            <span className="sidebar-glow-light" style={atTop(240)} />
            {GLOW_ORBITS.map((orbit) => (
                <span key={orbit.size} className="sidebar-glow-orbit" style={{ ...atTop(orbit.size), '--sidebar-glow-alpha': orbit.alpha } as CSSProperties} />
            ))}
        </div>
    );
}

/**
 * `sidebar/Sidebar.tsx`: the wordmark past the traffic lights, what waits on you, then the views. An
 * extension's cards stand at its foot (`SidebarCards.tsx`), and its `sidebarFooter` slot opens the footer.
 */
export function Sidebar({
    waiting,
    rows,
    cards,
    footer
}: {
    readonly waiting: readonly SidebarRow[];
    readonly rows: readonly (SidebarRow | 'separator')[];
    readonly cards?: ReactNode;
    readonly footer?: ReactNode;
}) {
    return (
        <aside className="relative isolate flex h-full w-[248px] shrink-0 flex-col border-r border-border bg-surface">
            <SidebarGlow />
            <div className="relative flex h-12 shrink-0 items-center justify-between pr-2 pl-[92px]">
                <TrafficLights className="absolute top-[18px] left-[17px]" />
                <span className="inline-flex h-6 items-center gap-1.75 font-brand text-[14px] font-semibold text-(--wordmark)">
                    <AppIcon size={18} className="rounded-[4px]" />
                    Ruimte
                </span>
                <IconButton icon={PanelLeftClose} />
            </div>
            <div className="mt-2 min-h-0 grow overflow-hidden px-2">
                <AnimatePresence initial={false}>
                    {waiting.length > 0 && (
                        <motion.div
                            key="waiting"
                            className="mb-3 flex flex-col gap-px"
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: 'auto' }}
                            exit={{ opacity: 0, height: 0 }}
                            transition={{ duration: 0.35, ease: EASE }}
                        >
                            <div className="flex items-center gap-1.5 px-2 py-1 text-[13px] font-medium text-text-faint">
                                <StatusDot status="needs-you" />
                                Needs you
                                <span className="ml-auto tabular-nums">{waiting.length}</span>
                            </div>
                            {waiting.map((row) => (
                                <Row key={row.id} row={row} />
                            ))}
                        </motion.div>
                    )}
                </AnimatePresence>
                <motion.div layout="position" className="flex flex-col gap-px" transition={{ duration: 0.35, ease: EASE }}>
                    <AnimatePresence initial={false}>
                        {rows.map((row, i) =>
                            row === 'separator' ? (
                                <div key={`separator-${i}`} className="flex h-6 items-center">
                                    <span className="-mx-2 h-px grow bg-border-soft" />
                                </div>
                            ) : (
                                <Row key={row.id} row={row} />
                            )
                        )}
                    </AnimatePresence>
                    <span className="flex h-8 items-center gap-2 rounded-md px-2 text-[14px] text-text-muted">
                        <Plus size={14} strokeWidth={1.75} /> New view
                    </span>
                </motion.div>
            </div>
            {cards}
            <div className="flex items-center justify-end gap-1 border-t border-border p-2">
                {footer}
                <span className="flex h-8 w-5 items-center justify-center">
                    <span className="size-2 rounded-full bg-status-idle" />
                </span>
            </div>
        </aside>
    );
}

/**
 * `shell/TopRow.tsx`: the project, and beside it the title of the view when it is the only one on screen.
 * `trailing` is what the view's bar adds before its close button, such as the `viewToolbar` slot.
 */
export function TopRow({
    project = 'acme-web',
    view,
    trailing
}: {
    readonly project?: string;
    readonly view?: { readonly icon: SidebarRow['icon']; readonly name: string };
    readonly trailing?: ReactNode;
}) {
    return (
        <div className="flex h-[47px] shrink-0 items-center gap-2 border-b border-border bg-surface pr-1.5 pl-2 text-[13px] text-text-muted">
            <span className="flex h-8 items-center gap-2 rounded-md px-2">
                <Laptop size={14} strokeWidth={1.75} />
                <ProjectGlyph letter="A" color="#f54900" />
                <span className="text-[14px] font-medium text-text">{project}</span>
                <ChevronDown size={14} strokeWidth={1.75} />
            </span>
            {view && (
                <>
                    <Separator />
                    <span className="flex min-w-0 items-center gap-2 pl-2 text-text">
                        <RowIcon icon={view.icon} />
                        <span className="truncate text-[14px] font-medium">{view.name}</span>
                    </span>
                    <span className="grow" />
                    {trailing}
                    <IconButton icon={X} size="sm" />
                </>
            )}
        </div>
    );
}

/** The panels with a button in the rail (`wiring/panels.ts`, `toolbar: true`). */
export type RailPanel = 'files' | 'git' | 'databases' | 'devices' | 'output';

function RailSeparator() {
    return <span className="my-1 h-px w-5 shrink-0 bg-border" />;
}

/**
 * `shell/ShellRail.tsx`: search, the launches, the panels and Routines, and at the foot the capture button,
 * Usage and Settings. An extension's panel gets a toggle in a group of its own, after Routines
 * (`PanelControls.tsx`). `capture` is the capture button while its picker is open (`open`) or while a view
 * or node is recorded (the time, under a red dot, `capture/CaptureButton.tsx`).
 */
export function Rail({
    panel,
    extension,
    capture
}: {
    readonly panel?: RailPanel;
    readonly extension?: { readonly icon: LucideIcon; readonly open: boolean; readonly badge?: string };
    readonly capture?: 'open' | { readonly time: string };
}) {
    // `.ade-workspace[data-side-panel] > .ade-workspace-rail`: an open panel gets a line between it and the rail.
    const panelOpen = panel !== undefined || extension?.open === true;

    return (
        <nav
            className={`flex w-12 shrink-0 flex-col items-center gap-1 bg-[color-mix(in_srgb,var(--surface)_70%,var(--surface-sunken))] pt-[7px] pb-2 ${panelOpen ? 'shadow-[inset_1px_0_var(--separator)]' : ''}`}
        >
            <IconButton icon={Search} />
            <span className="mt-[3px] mb-1 h-px w-5 shrink-0 bg-border" />
            <IconButton icon={Play} />
            <RailSeparator />
            <IconButton icon={Folder} active={panel === 'files'} />
            <IconButton icon={GitBranch} active={panel === 'git'} />
            <RailSeparator />
            <IconButton icon={Database} active={panel === 'databases'} />
            <IconButton icon={TabletSmartphone} active={panel === 'devices'} />
            <RailSeparator />
            <IconButton icon={Package} active={panel === 'output'} />
            <IconButton icon={Clock} />
            {extension && (
                <>
                    <RailSeparator />
                    <span className="relative">
                        <IconButton icon={extension.icon} active={extension.open} />
                        {extension.badge !== undefined && (
                            <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-xs text-accent-text">
                                {extension.badge}
                            </span>
                        )}
                    </span>
                </>
            )}
            <span className="grow" />
            {typeof capture === 'object' ? (
                <span className="flex w-10 shrink-0 flex-col items-center gap-0.5 rounded-md py-1 text-xs text-text">
                    <span className="size-2 rounded-full bg-status-error" />
                    <span className="tabular-nums">{capture.time}</span>
                </span>
            ) : (
                <IconButton icon={Video} active={capture === 'open'} />
            )}
            <RailSeparator />
            <IconButton icon={ChartNoAxesColumn} />
            <IconButton icon={Settings} />
        </nav>
    );
}

/** A surface that floats over a view: the dock, a toast. */
export const FLOAT = 'border border-border bg-[color-mix(in_srgb,var(--surface-raised)_88%,transparent)] shadow-float backdrop-blur-[14px]';

/** Zoom out, the zoom level, zoom in and fit, as the dock and a drawing view's toolbar show them. */
export function ZoomControls() {
    return (
        <span className="inline-flex items-center gap-px">
            <IconButton icon={Minus} />
            <span className="flex h-8 min-w-14 items-center justify-center rounded-lg px-1 text-[13px] text-text-muted tabular-nums">100%</span>
            <IconButton icon={Plus} />
            <IconButton icon={Maximize} />
        </span>
    );
}

/** The dock of a canvas view: what waits and works, add, zoom and lock. */
export function Dock({ waiting = 0, working = 0, finished = 0 }: { readonly waiting?: number; readonly working?: number; readonly finished?: number }) {
    const counts = waiting + working + finished > 0;
    return (
        <div className={`flex items-center gap-2 rounded-xl p-1 ${FLOAT}`}>
            {counts && (
                <>
                    {/* `StatusSummary.tsx` opens with the attention queue, then the counts. */}
                    <IconButton icon={ListChecks} />
                    {waiting > 0 && (
                        <Button size="md" className="gap-1.5 text-text">
                            <StatusDot status="needs-you" />
                            <span className="tabular-nums">{waiting}</span>
                        </Button>
                    )}
                    {working > 0 && (
                        <span className="flex h-8 items-center gap-1.5 px-3 text-[13px] font-medium text-text-muted tabular-nums">
                            <StatusDot status="running" />
                            {working}
                        </span>
                    )}
                    {finished > 0 && (
                        <span className="flex h-8 items-center gap-1.5 px-3 text-[13px] font-medium text-text-muted tabular-nums">
                            <CircleCheck size={12} strokeWidth={1.75} className="text-status-idle" />
                            {finished}
                        </span>
                    )}
                    <Separator />
                </>
            )}
            <IconButton icon={Plus} />
            <Separator />
            <ZoomControls />
            <Separator />
            <span className="inline-flex items-center gap-px">
                <IconButton icon={LockOpen} />
                <IconButton icon={LayoutTemplate} />
            </span>
        </div>
    );
}

/** The bar above a cell once the grid holds more than one (`CellToolbar.tsx`). */
export function CellToolbar({
    icon,
    name,
    focused,
    children
}: {
    readonly icon: SidebarRow['icon'];
    readonly name: string;
    readonly focused: boolean;
    readonly children?: ReactNode;
}) {
    return (
        <div
            className={`flex h-10 shrink-0 items-center gap-2 overflow-hidden border-b border-border pr-1.5 pl-2 text-[13px] transition-colors duration-300 ${focused ? 'bg-surface text-text' : 'bg-[#0e0e10] text-text-muted'}`}
        >
            <span className="flex min-w-0 items-center gap-2 pl-1">
                <RowIcon icon={icon} />
                <span className="truncate font-medium">{name}</span>
            </span>
            <span className="grow" />
            {children}
            <IconButton icon={X} size="sm" />
        </div>
    );
}

/** The title bar of a window on the project, for a scene that shows less than the whole app. */
export function WindowBar() {
    return (
        <div className="flex h-10 shrink-0 items-center gap-3 border-b border-border bg-surface px-4">
            <TrafficLights />
            <span className="text-[13px] text-text-muted">acme-web</span>
        </div>
    );
}

/**
 * The desktop window around it all: the sidebar and the work on one sheet with the top row above the view
 * and whatever floats over it (the dock, the prompt stack), and the rail behind the sheet at the right.
 */
export function AppWindow({
    sidebar,
    toolbar,
    rail,
    sidePanel,
    children
}: {
    readonly sidebar: ReactNode;
    readonly toolbar: ReactNode;
    readonly rail: ReactNode;
    /** A panel opened from the rail, such as the plan: behind the sheet, between it and the rail (`ade-workspace-side-panel`). */
    readonly sidePanel?: ReactNode;
    readonly children: ReactNode;
}) {
    return (
        <div className="flex h-full w-full overflow-hidden rounded-[12px] border border-white/10 bg-[color-mix(in_srgb,var(--surface)_70%,var(--surface-sunken))] text-[14px] text-text shadow-[0_40px_120px_-20px_rgb(0_0_0/0.8),0_0_0_1px_rgb(0_0_0/0.6)]">
            {/* `.ade-workspace-sheet`: a rounded right edge, its hairline and its shadow over the rail. Inside the
                workspace `--border` is `--separator`, which this hairline draws in. */}
            <div className="relative z-1 flex min-w-0 grow overflow-hidden rounded-r-[12px] bg-surface shadow-[0_0_0_1px_var(--separator),var(--sheet-shadow)]">
                {sidebar}
                <main className="flex min-w-0 grow flex-col">
                    {toolbar}
                    <div className="relative min-h-0 grow overflow-hidden">{children}</div>
                </main>
            </div>
            {sidePanel}
            {rail}
        </div>
    );
}
