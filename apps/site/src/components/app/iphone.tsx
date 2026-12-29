'use client';

import { Spinner } from '@adecore/ui';
import { CalendarClock, CircleCheck, Folders, Inbox, type LucideIcon, MessageSquarePlus, Search, Server } from 'lucide-react';
import { type ReactNode, useId } from 'react';
import { type Cli, CliMark } from './canvas.tsx';
import { EDGE, IPHONE, SCREEN } from './iphone-size.ts';
import { Reveal } from './primitives.tsx';

const RIM = 5;

/* The Action button and the two for volume on the left, the side button on the right. */
const BUTTONS = [
    { side: 'left', y: 160, h: 34 },
    { side: 'left', y: 221, h: 64 },
    { side: 'left', y: 300, h: 64 },
    { side: 'right', y: 262, h: 101 }
] as const;

/* A corner that starts 13% before its circle does and eases into it, as the mask of the simulator shows. */
function outline(inset: number): string {
    const [w, h, r] = [IPHONE.w - inset, IPHONE.h - inset, SCREEN.r + EDGE - inset];
    const near = r * 0.055;
    const far = r * 0.7;
    const start = r * 1.13;
    const ease = r * 0.93;
    const i = inset;

    return [
        `M${i + start} ${i}`,
        `H${w - start}`,
        `C${w - ease} ${i} ${w - far - r * 0.1} ${i + near * 0.25} ${w - far} ${i + near * 0.83}`,
        `A${r} ${r} 0 0 1 ${w - near * 0.83} ${i + far}`,
        `C${w - near * 0.25} ${i + far + r * 0.1} ${w} ${i + ease} ${w} ${i + start}`,
        `V${h - start}`,
        `C${w} ${h - ease} ${w - near * 0.25} ${h - far - r * 0.1} ${w - near * 0.83} ${h - far}`,
        `A${r} ${r} 0 0 1 ${w - far} ${h - near * 0.83}`,
        `C${w - far - r * 0.1} ${h - near * 0.25} ${w - ease} ${h} ${w - start} ${h}`,
        `H${i + start}`,
        `C${i + ease} ${h} ${i + far + r * 0.1} ${h - near * 0.25} ${i + far} ${h - near * 0.83}`,
        `A${r} ${r} 0 0 1 ${i + near * 0.83} ${h - far}`,
        `C${i + near * 0.25} ${h - far - r * 0.1} ${i} ${h - ease} ${i} ${h - start}`,
        `V${i + start}`,
        `C${i} ${i + ease} ${i + near * 0.25} ${i + far + r * 0.1} ${i + near * 0.83} ${i + far}`,
        `A${r} ${r} 0 0 1 ${i + far} ${i + near * 0.83}`,
        `C${i + far + r * 0.1} ${i + near * 0.25} ${i + ease} ${i} ${i + start} ${i}Z`
    ].join('');
}

const BODY = outline(0);
const GLASS = outline(RIM);
const SCREEN_EDGE = outline(EDGE);

/* Signal, Wi-Fi and a full battery. */
function StatusIcons() {
    return (
        <svg width="78" height="14" viewBox="0 0 78 14" fill="currentColor" aria-hidden>
            {[4, 6.5, 9, 12].map((height, i) => (
                <rect key={height} x={i * 4.8} y={13 - height} width={3.2} height={height} rx={0.9} />
            ))}
            <path d="M33.5 13.2 31.2 10.9a3.3 3.3 0 0 1 4.6 0Z" />
            <path d="M29.4 9a5.9 5.9 0 0 1 8.2 0M26.8 6.2a9.6 9.6 0 0 1 13.4 0" fill="none" stroke="currentColor" strokeWidth="2.1" />
            <rect x="47.5" y="0.5" width="25" height="12.5" rx="4" fill="none" stroke="currentColor" strokeOpacity="0.4" />
            <rect x="49" y="2" width="22" height="9.5" rx="2.6" />
            <path d="M74 4.8c1 .3 1.6 1 1.6 2s-.6 1.7-1.6 2Z" fillOpacity="0.5" />
        </svg>
    );
}

/** An iPhone 18 Pro in silver, seen from the front. `light` is for a screen that is light behind the status bar. */
export function IPhone({ light = false, children }: { readonly light?: boolean; readonly children: ReactNode }) {
    const rim = useId();

    return (
        <div
            className="relative shrink-0"
            style={{ width: IPHONE.w, height: IPHONE.h, fontFamily: '-apple-system, BlinkMacSystemFont, system-ui, sans-serif' }}
        >
            <svg
                viewBox={`0 0 ${IPHONE.w} ${IPHONE.h}`}
                className="absolute inset-0 overflow-visible"
                style={{ filter: 'drop-shadow(0 30px 40px rgb(0 0 0 / 0.55))' }}
                aria-hidden
            >
                <defs>
                    <linearGradient id={rim} x1="0" x2="1" y1="0" y2="0">
                        <stop offset="0" stopColor="#8f9196" />
                        <stop offset="0.006" stopColor="#f1f2f4" />
                        <stop offset="0.014" stopColor="#a9abb0" />
                        <stop offset="0.5" stopColor="#d9dadd" />
                        <stop offset="0.986" stopColor="#a9abb0" />
                        <stop offset="0.994" stopColor="#f1f2f4" />
                        <stop offset="1" stopColor="#8f9196" />
                    </linearGradient>
                </defs>
                {BUTTONS.map(({ side, y, h }) => (
                    <rect
                        key={y}
                        x={side === 'left' ? -2.5 : IPHONE.w - 3}
                        y={y}
                        width={5.5}
                        height={h}
                        rx={1.8}
                        fill="#b4b6ba"
                        stroke="#6d6f74"
                        strokeWidth={0.5}
                    />
                ))}
                <path d={BODY} fill={`url(#${rim})`} />
                <path d={GLASS} fill="#050506" stroke="#4b4c50" strokeWidth={0.8} />
            </svg>
            <div className="absolute inset-0" style={{ clipPath: `path('${SCREEN_EDGE}')` }}>
                <div className="absolute flex flex-col overflow-hidden bg-surface" style={{ inset: EDGE }}>
                    {children}
                    <div className={`absolute inset-x-0 top-0 h-[62px] text-[17px] font-semibold ${light ? 'text-black' : 'text-white'}`}>
                        <span className="absolute top-[21px] left-0 w-[153px] text-center leading-[22px]">9:41</span>
                        <span className="absolute top-[14px] left-1/2 h-[37px] w-[95px] -translate-x-1/2 rounded-full bg-black" />
                        <span className="absolute top-[21px] right-0 flex h-[22px] w-[153px] items-center justify-center gap-1.5">
                            <StatusIcons />
                        </span>
                    </div>
                </div>
            </div>
        </div>
    );
}

/* `Navigation/PhoneHome.swift`: the tabs in the bar and their Lucide icons. */
const TABS: readonly { readonly label: string; readonly icon: LucideIcon }[] = [
    { label: 'Inbox', icon: Inbox },
    { label: 'Projects', icon: Folders },
    { label: 'Routines', icon: CalendarClock },
    { label: 'Machines', icon: Server }
];

interface PhoneRequest {
    readonly title: string;
    readonly command: string;
    readonly time: string;
}

interface PhoneWork {
    readonly cli: Cli;
    readonly title: string;
    readonly line: string;
    readonly time: string;
}

/** The Inbox of the iPhone app (`Now/InboxPage.swift`), with a waiting chat answered on its card (`Now/NowCard.swift`). */
export function PhoneInbox({
    request,
    working,
    pressed = false
}: {
    readonly request: PhoneRequest | null;
    readonly working: readonly PhoneWork[];
    readonly pressed?: boolean;
}) {
    return (
        <div className="absolute inset-0 bg-surface text-text">
            <div className="absolute top-[62px] right-4 flex gap-3">
                <span className="grid size-11 place-items-center rounded-full border border-white/10 bg-white/6">
                    <MessageSquarePlus size={20} strokeWidth={2} />
                </span>
                <span className="grid size-11 place-items-center rounded-full border border-white/10 bg-white/6 text-[17px] font-semibold">A</span>
            </div>
            <div className="absolute inset-x-0 top-[118px]">
                <div className="px-4 text-[34px] leading-[41px] font-bold tracking-[0.01em]">Inbox</div>
                <PhoneSection title="Needs you" count={request ? 1 : undefined} />
                <Reveal shown={request !== null} y={0}>
                    {request && (
                        <div className="mx-4 flex flex-col gap-3 rounded-[20px] border border-white/6 bg-[#18181c] p-[18px]">
                            <div className="flex items-center gap-3">
                                <span className="grid w-5 shrink-0 place-items-center self-start pt-0.5 text-text">
                                    <CliMark cli="claude" size={17} />
                                </span>
                                <span className="min-w-0 grow">
                                    <span className="block truncate text-[15px] leading-5 font-semibold">{request.title}</span>
                                    <span className="block text-[12px] leading-4 text-text-muted">acme-web</span>
                                </span>
                                <span className="text-[12px] text-text-muted">{request.time}</span>
                                <span className="size-1.5 rounded-full bg-status-needs-you" />
                            </div>
                            <div className="rounded-[10px] bg-white/5 px-3 py-2.5 font-mono text-[13px] leading-[18px]">{request.command}</div>
                            <div className="flex items-center gap-2 text-[15px] font-medium">
                                <span className="grid h-9 place-items-center rounded-full bg-white/8 px-4">Deny</span>
                                <span className="grid h-9 place-items-center rounded-full bg-white/8 px-4">Reply…</span>
                                <span className="grid h-9 place-items-center rounded-full bg-white/8 px-4">Open</span>
                                <span className="grow" />
                                <span
                                    className={`grid h-9 place-items-center rounded-full bg-accent px-5 font-semibold text-white transition-[scale,opacity] duration-200 ${pressed ? 'scale-95 opacity-75' : ''}`}
                                >
                                    Allow
                                </span>
                            </div>
                        </div>
                    )}
                </Reveal>
                {request === null && (
                    <div className="flex h-[50px] items-center gap-3 px-5 text-[16px]">
                        <CircleCheck size={18} strokeWidth={2} className="mx-px shrink-0 text-status-idle" /> Nothing needs you
                    </div>
                )}
                <PhoneSection title="Working" count={working.length} />
                {working.map(({ cli, title, line, time }) => (
                    <div key={title} className="flex pl-5">
                        <span className="grid w-5 shrink-0 place-items-center text-text-muted">
                            <CliMark cli={cli} size={17} />
                        </span>
                        <span className="ml-3 flex h-16 min-w-0 grow items-center gap-2 border-b border-white/7 pr-5">
                            <span className="min-w-0 grow">
                                <span className="block truncate text-[16px] leading-[21px]">{title}</span>
                                <span className="mt-0.5 block truncate text-[13px] leading-[18px] text-text-muted">{line}</span>
                            </span>
                            <span className="text-[15px] text-text-muted tabular-nums">{time}</span>
                            <Spinner size={12} className="text-status-running" />
                        </span>
                    </div>
                ))}
            </div>
            {/* The search tab has the `search` role, which iOS draws as a round button of its own beside the bar. */}
            <div className="absolute inset-x-[21px] bottom-[21px] flex justify-between">
                <div className="flex h-[62px] w-[290px] rounded-full border border-white/10 bg-[#1e1e22] p-1">
                    {TABS.map(({ label, icon: Icon }, i) => (
                        <span
                            key={label}
                            className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-full text-[10px] font-semibold ${i === 0 ? 'bg-white/8 text-accent' : 'text-text'}`}
                        >
                            <Icon size={20} strokeWidth={2} />
                            {label}
                        </span>
                    ))}
                </div>
                <span className="grid size-[62px] place-items-center rounded-full border border-white/10 bg-[#1e1e22]">
                    <Search size={20} strokeWidth={2.25} />
                </span>
            </div>
        </div>
    );
}

function PhoneSection({ title, count }: { readonly title: string; readonly count?: number | undefined }) {
    return (
        <div className="flex justify-between px-5 pt-[18px] pb-2 text-[13px] leading-[18px] font-semibold text-text-muted">
            {title}
            <span className="tabular-nums">{count}</span>
        </div>
    );
}
