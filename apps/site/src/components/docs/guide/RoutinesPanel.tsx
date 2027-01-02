'use client';

import { EntryRow, SectionLabel, Segmented } from '@adecore/ui';
import {
    CalendarDays,
    ChevronDown,
    CircleCheck,
    Clock,
    Hand,
    Hash,
    Maximize2,
    MoreHorizontal,
    Package,
    Play,
    Plus,
    Rocket,
    SquareTerminal,
    X
} from 'lucide-react';
import type { ReactNode } from 'react';
import { type Cli, CliMark } from '../../app/canvas.tsx';
import { IconButton } from '../../app/primitives.tsx';
import { Stage } from '../../film/Stage.tsx';
import { GuideWindow, SidePanel } from './parts.tsx';

interface Row {
    readonly title: string;
    readonly detail: string;
    readonly time: string;
    readonly icon: ReactNode;
    readonly selected?: boolean;
}

function mark(cli: Cli): ReactNode {
    return <CliMark cli={cli} />;
}

const NEEDS_YOU: readonly Row[] = [
    {
        title: 'Issue triage',
        detail: 'Is "Cart empties on sign-in" a bug or a feature?',
        time: '09:00',
        icon: <Hand size={14} strokeWidth={1.75} className="text-status-needs-you" />
    }
];
const TODAY: readonly Row[] = [
    {
        title: 'Health check',
        detail: 'Every hour until 18:00',
        time: '13:00',
        icon: <SquareTerminal size={14} strokeWidth={1.75} className="text-text-muted" />
    },
    { title: 'Nightly build', detail: 'Starts Build', time: '23:00', icon: <Rocket size={14} strokeWidth={1.75} className="text-text-muted" /> }
];
const TOMORROW: readonly Row[] = [
    { title: 'Morning summary', detail: 'Checkout is ready to ship, one check still fails.', time: '08:00', icon: mark('claude'), selected: true },
    { title: 'Dependency updates', detail: 'Three packages are behind, none of them is urgent.', time: '10:00', icon: mark('codex') }
];

/* `routines/RoutinesPanel.tsx`, the card of a routine beside it (`routines/RoutineFlyout.tsx`) pointing at its row. */
export function RoutinesPanel() {
    return (
        <Stage
            width={1200}
            height={560}
            label="The Routines panel at the right, on Next. Issue triage stands under Needs you with its question, then the routines of today and tomorrow with their times. Beside the panel a card points at Morning summary: its result of today, the run before it, and when it runs next."
            crop={{ x: 320, y: 0, w: 880, h: 560 }}
        >
            <GuideWindow
                view={{ icon: Hash, name: 'Checkout' }}
                selected="checkout"
                panel="routines"
                sidePanel={
                    <SidePanel
                        title="Routines"
                        width={372}
                        leading={
                            <span className="flex h-7 items-center gap-1.5 px-2 text-[13px] text-text-muted">
                                This project
                                <ChevronDown size={12} strokeWidth={1.75} />
                            </span>
                        }
                        actions={<IconButton icon={Plus} size="sm" />}
                    >
                        <div className="shrink-0 px-2 pt-2">
                            <Segmented
                                fill
                                label="What to show"
                                value="next"
                                onValueChange={() => undefined}
                                options={[
                                    { id: 'next', label: 'Next', icon: Clock },
                                    { id: 'week', label: 'Week', icon: CalendarDays },
                                    { id: 'results', label: 'Results', icon: Package }
                                ]}
                            />
                        </div>
                        <div className="min-h-0 grow overflow-hidden px-2 pb-2">
                            <Group label="Needs you" rows={NEEDS_YOU} urgent />
                            <Group label="Today" rows={TODAY} />
                            <Group label="Tomorrow" rows={TOMORROW} />
                        </div>
                    </SidePanel>
                }
            >
                <div className="canvas-dots absolute inset-0" />
                <Card />
            </GuideWindow>
        </Stage>
    );
}

function Group({ label, rows, urgent = false }: { readonly label: string; readonly rows: readonly Row[]; readonly urgent?: boolean }) {
    return (
        <section className="flex flex-col gap-0.5">
            <SectionLabel className="flex items-center gap-2 px-2 pt-3 pb-1">
                {urgent && <span className="size-1.5 rounded-full bg-status-needs-you" />}
                {label}
                <span className="ml-auto tabular-nums">{rows.length}</span>
            </SectionLabel>
            {rows.map((row) => (
                <EntryRow key={row.title} {...row} />
            ))}
        </section>
    );
}

function Card() {
    return (
        <div className="absolute right-3 bottom-14 w-[440px] rounded-[14px] border border-border bg-surface-raised shadow-float">
            <span className="absolute -right-[7px] bottom-[98px] size-3 rotate-45 border border-border border-b-transparent border-l-transparent bg-surface-raised" />
            <header className="flex h-11 items-center gap-1 border-b border-border pr-2 pl-4">
                <CliMark cli="claude" />
                <span className="ml-1 truncate text-sm font-semibold">Morning summary</span>
                <span className="ml-1 shrink-0 text-xs text-text-muted tabular-nums">Today 08:00</span>
                <span className="grow" />
                <IconButton icon={Play} size="sm" />
                <IconButton icon={MoreHorizontal} size="sm" />
                <IconButton icon={Maximize2} size="sm" />
                <IconButton icon={X} size="sm" />
            </header>
            <div className="px-4 pt-3">
                <Segmented
                    label="Show"
                    size="sm"
                    value="result"
                    onValueChange={() => undefined}
                    options={[
                        { id: 'result', label: 'Result' },
                        { id: 'chat', label: 'Chat' }
                    ]}
                />
            </div>
            <div className="flex flex-col gap-2 p-4 text-sm">
                <span className="font-semibold">Checkout is ready to ship</span>
                <span className="text-text-muted">One check still fails, on the cart of a signed-out visitor. Two changes wait for your review.</span>
            </div>
            <section className="px-2 pb-2">
                <SectionLabel className="px-2 pb-1">Earlier</SectionLabel>
                <span className="flex h-8 items-center gap-2 px-2 text-sm">
                    <CircleCheck size={14} strokeWidth={1.75} className="shrink-0 text-status-idle" />
                    Yesterday 08:00
                </span>
            </section>
            <footer className="flex h-10 items-center border-t border-border px-4 text-xs text-text-muted">
                Weekdays at 08:00
                <span className="ml-auto tabular-nums">Next tomorrow 08:00</span>
            </footer>
        </div>
    );
}
