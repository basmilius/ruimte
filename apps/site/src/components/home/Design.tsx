'use client';

import {
    BookmarkPlus,
    ChevronDown,
    CodeXml,
    FileCode2,
    ListPlus,
    MessageSquarePlus,
    MousePointer2,
    PenLine,
    Send,
    Share,
    SquareMousePointer,
    SwatchBook
} from 'lucide-react';
import type { ReactNode } from 'react';
import { AssistantText, ChangedFiles, Composer, ToolRow, TurnHeader, UserBubble } from '../app/chat.tsx';
import { CellToolbar, ZoomControls } from '../app/chrome.tsx';
import { Button, PersonCursor, Reveal, Separator, Typed } from '../app/primitives.tsx';
import { useNarrow } from '../film/narrow.ts';
import { useTimeline } from '../film/playback.ts';
import { Stage } from '../film/Stage.tsx';
import { MUGS } from './mugs.ts';
import { SECTION, WIDE } from './Section.tsx';
import { Mug } from './shop.tsx';

// ask, options land, point at a button, write, add the comment, send it, the option changes (held)
const STEPS = [1400, 3200, 1300, 3400, 1500, 1900, 5200] as const;

const TOOLS = [MousePointer2, MessageSquarePlus, SquareMousePointer, PenLine] as const;

const OPTION = { w: 250, h: 456, y: 146 } as const;

/* Where the first Restore button of option 1b stands, in the scene and in the option. */
const PICKED = { x: 168, y: 168, w: 66, h: 26 } as const;

const OPTION_X = [400, 675, 950] as const;

const COMMENT = 'One button for the whole cart, not one per mug.';

/* Where the person's pointer stands in each step. */
const CURSOR: readonly { readonly x: number; readonly y: number; readonly click: boolean }[] = [
    { x: 900, y: 400, click: false },
    { x: 989, y: 58, click: true },
    { x: OPTION_X[1] + PICKED.x + 40, y: OPTION.y + PICKED.y + 14, click: true },
    { x: 1078, y: 474, click: false },
    { x: 580, y: 62, click: true },
    { x: 640, y: 120, click: false },
    { x: 940, y: 610, click: false }
];

/** A board of designs beside the chat that drew them. */
export function Design() {
    return (
        <div className="border-t border-border">
            <section className={SECTION}>
                <h2 className="mx-auto max-w-[18ch] text-center font-display text-[36px] leading-[1.06] font-medium tracking-[-0.038em] text-balance sm:text-[56px]">
                    Point at what you would change
                </h2>
                <div className={`-mx-5 mt-14 overflow-hidden border-y border-border sm:mx-0 sm:mt-16 sm:rounded-picture sm:border ${WIDE}`}>
                    <Stage
                        width={1240}
                        height={700}
                        crop={{ x: 660, y: 92, w: 390, h: 530 }}
                        label="A design view: a chat on the left and a board with three options for the saved carts page on the right. A person picks the comment tool, clicks a Restore button in option 1b and writes that one button for the whole cart is enough. The agent changes that option."
                    >
                        <Scene />
                    </Stage>
                </div>
                <div className="mt-10 grid gap-x-16 gap-y-4 text-[17px] leading-relaxed text-text-muted sm:grid-cols-2">
                    <p>Ask for a few directions and they land side by side on a board, each one a real page in HTML, in your project.</p>
                    <p>Comment on an element, draw over it or edit it yourself. Implement hands the option you keep to a chat that builds it.</p>
                </div>
            </section>
        </div>
    );
}

function Scene() {
    const step = useTimeline(STEPS);
    const narrow = useNarrow();
    const changed = step >= 6;
    const cursor = CURSOR[step]!;

    return (
        <div className="absolute inset-0 flex flex-col bg-surface text-[14px]">
            <CellToolbar icon={SwatchBook} name="Saved carts page" focused>
                <Button>
                    <BookmarkPlus size={14} strokeWidth={1.75} /> Save version
                </Button>
                <Button>
                    <Share size={14} strokeWidth={1.75} /> Export
                </Button>
                <Button variant="primary">
                    <CodeXml size={14} strokeWidth={1.75} /> Implement
                </Button>
            </CellToolbar>
            <div className="flex min-h-0 grow">
                <div className="flex w-[360px] shrink-0 flex-col border-r border-border">
                    <div className="flex min-h-0 grow flex-col gap-4 overflow-hidden px-4 pt-4">
                        <UserBubble>Three directions for the saved carts page, on one board.</UserBubble>
                        <TurnHeader seconds={step >= 1 ? 108 : 64} state={step >= 1 ? 'done' : 'working'} counts="1 step" />
                        {step === 0 && <ToolRow tool="edit" detail="Saved carts.html" live />}
                        <AssistantText shown={step >= 1} text="1a is a plain list, 1b leads with the pictures and 1c shows one cart at a time." />
                        <Reveal shown={step >= 1} delay={1.2}>
                            <ChangedFiles paths={['Saved carts.html']} added={214} removed={0} />
                        </Reveal>
                        <Reveal shown={step >= 5} className="flex flex-col gap-4">
                            <UserBubble>
                                <span className="font-mono text-[13px] text-text-muted">1b · button.restore</span>
                                <br />
                                {COMMENT}
                            </UserBubble>
                            <TurnHeader seconds={changed ? 19 : 4} state={changed ? 'done' : 'working'} counts="1 step" />
                            {!changed && <ToolRow tool="edit" detail="Saved carts.html" live />}
                        </Reveal>
                        <AssistantText shown={changed} text="1b has one button now, under the mugs." />
                        <Reveal shown={changed} delay={0.8}>
                            <ChangedFiles paths={['Saved carts.html']} added={3} removed={8} />
                        </Reveal>
                    </div>
                    <div className="px-3 pt-2 pb-3">
                        <Composer working={step === 0 || step === 5} />
                    </div>
                </div>
                <div className="flex min-w-0 grow flex-col">
                    <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border bg-surface pr-1.5 pl-3 text-[13px]">
                        <FileCode2 size={14} strokeWidth={1.75} className="text-text-muted" />
                        <span className="text-[14px] font-medium text-text">Saved carts</span>
                        <ChevronDown size={14} strokeWidth={1.75} className="text-text-muted" />
                        <Reveal shown={step === 4} y={0} className="ml-1">
                            <Button variant="secondary">
                                <Send size={14} strokeWidth={1.75} /> Send 1 comment
                            </Button>
                        </Reveal>
                        <span className="grow" />
                        <span className="flex rounded-lg bg-surface-sunken p-0.5">
                            {TOOLS.map((Icon, i) => (
                                <span
                                    key={i}
                                    className={`grid h-6 w-7 place-items-center rounded-md ${(step >= 2 && step < 5 ? 1 : 0) === i ? 'bg-surface-active text-text' : 'text-text-muted'}`}
                                >
                                    <Icon size={14} strokeWidth={1.75} />
                                </span>
                            ))}
                        </span>
                        <Separator />
                        <ZoomControls />
                    </div>
                    <div className="canvas-dots min-h-0 grow" />
                </div>
            </div>

            <Option at={0} id="1a" name="List" shown={step >= 1}>
                <ListOption />
            </Option>
            <Option at={1} id="1b" name="Pictures" shown={step >= 1}>
                <PicturesOption changed={changed} />
            </Option>
            <Option at={2} id="1c" name="One cart" shown={step >= 1}>
                <OneCartOption />
            </Option>

            <Reveal shown={step >= 2 && step < 5} y={0}>
                <span
                    className="absolute rounded-full outline-2 outline-offset-2 outline-accent"
                    style={{ left: OPTION_X[1] + PICKED.x, top: OPTION.y + PICKED.y, width: PICKED.w, height: PICKED.h }}
                />
            </Reveal>
            <Reveal shown={step === 3} y={0}>
                <div
                    className="absolute flex w-[300px] flex-col gap-2 rounded-lg border border-border bg-surface-raised p-3 shadow-float"
                    style={{ left: narrow ? 700 : OPTION_X[1] + PICKED.x, top: OPTION.y + PICKED.y + PICKED.h + 8 }}
                >
                    <span className="font-mono text-[13px] text-text-muted">1b · button.restore</span>
                    <div className="h-[72px] rounded-md border border-accent bg-surface-sunken px-2.5 py-2 leading-[21px] text-text">
                        <Typed shown text={COMMENT} speed={42} caret />
                    </div>
                    <div className="flex justify-end gap-1">
                        <Button>Cancel</Button>
                        <Button variant="secondary">
                            <ListPlus size={14} strokeWidth={1.75} /> Add comment
                        </Button>
                    </div>
                </div>
            </Reveal>
            <PersonCursor x={cursor.x} y={cursor.y} click={cursor.click} />
        </div>
    );
}

function Option({
    at,
    id,
    name,
    shown,
    children
}: {
    readonly at: 0 | 1 | 2;
    readonly id: string;
    readonly name: string;
    readonly shown: boolean;
    readonly children: ReactNode;
}) {
    return (
        <Reveal shown={shown} delay={at * 0.35} y={14}>
            <div className="absolute" style={{ left: OPTION_X[at], top: OPTION.y - 30, width: OPTION.w }}>
                <div className="flex h-[30px] gap-2 text-[14px] text-text">
                    <span className="font-medium">{id}</span>
                    <span className="text-text-muted">{name}</span>
                </div>
                <div className="relative overflow-hidden rounded-lg bg-[#faf8f4] p-4 text-[13px] text-[#1f1d1a] shadow-node" style={{ height: OPTION.h }}>
                    <div className="text-[18px] leading-6 font-semibold tracking-[-0.02em]">Saved carts</div>
                    {children}
                </div>
            </div>
        </Reveal>
    );
}

function ListOption() {
    return (
        <>
            <div className="mt-1 text-[12px] text-[#6d675d]">Kept for 30 days</div>
            {MUGS.map(({ name, price, color }) => (
                <div key={name} className="flex h-[76px] items-center gap-3 border-b border-[#e6e0d5]">
                    <Mug color={color} size={30} />
                    <span className="grow">
                        <span className="block font-medium">{name}</span>
                        <span className="text-[#6d675d]">{price}</span>
                    </span>
                    <span className="underline underline-offset-2">Restore</span>
                </div>
            ))}
            <div className="mt-4 flex justify-between font-medium">
                Total <span>$54</span>
            </div>
        </>
    );
}

function PicturesOption({ changed }: { readonly changed: boolean }) {
    return (
        <>
            {MUGS.slice(0, 2).map(({ name, price, color, ground }, i) => (
                <div key={name} className="absolute inset-x-4" style={{ top: 52 + i * 164 }}>
                    <div className="grid h-[106px] place-items-center rounded-lg" style={{ background: ground }}>
                        <Mug color={color} size={66} />
                    </div>
                    <div className="flex h-[46px] items-center justify-between">
                        <span>
                            <span className="block leading-4 font-medium">{name}</span>
                            <span className="text-[12px] text-[#6d675d]">{price}</span>
                        </span>
                        {!changed && (
                            <span className="grid h-[26px] w-[66px] place-items-center rounded-full bg-[#1f1d1a] text-[12px] font-medium text-white">
                                Restore
                            </span>
                        )}
                    </div>
                </div>
            ))}
            <Reveal shown={changed} className="absolute inset-x-4 bottom-4">
                <span className="grid h-10 place-items-center rounded-full bg-[#1f1d1a] font-medium text-white">Restore this cart</span>
            </Reveal>
        </>
    );
}

function OneCartOption() {
    return (
        <>
            <div className="mt-4 rounded-xl bg-[#ece6da] px-4 py-7">
                <div className="flex items-end justify-center gap-1">
                    {MUGS.map(({ name, color }) => (
                        <Mug key={name} color={color} size={56} />
                    ))}
                </div>
            </div>
            <div className="mt-5 text-[22px] leading-7 font-semibold tracking-[-0.025em]">Three mugs, saved on Tuesday</div>
            <div className="mt-2 text-[#6d675d]">$54, kept until January 21</div>
            <span className="mt-6 grid h-10 place-items-center rounded-full bg-[#1f1d1a] font-medium text-white">Restore</span>
            <div className="mt-6 flex justify-center gap-1.5">
                {[1, 0.25, 0.25].map((opacity, i) => (
                    <span key={i} className="size-1.5 rounded-full bg-[#1f1d1a]" style={{ opacity }} />
                ))}
            </div>
        </>
    );
}
