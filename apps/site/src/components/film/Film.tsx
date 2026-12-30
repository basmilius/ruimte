'use client';

import { FileCode2, SwatchBook, Terminal } from 'lucide-react';
import { motion } from 'motion/react';
import type { ReactNode } from 'react';
import { AssistantText, ChangedFiles, Composer, TaskRow, ToolGroup, TurnHeader, UserBubble, WentOn } from '../app/chat.tsx';
import { AppWindow, CellToolbar, Rail, Sidebar, type SidebarRow, TopRow } from '../app/chrome.tsx';
import { type DiffLine, DiffLines } from '../app/diff.tsx';
import type { Rect } from '../app/edge-route.ts';
import { Reveal } from '../app/primitives.tsx';
import { type Subagent, SubagentList, SubagentPill } from '../app/subagents.tsx';
import { useNarrow } from './narrow.ts';
import { EASE, useTicks, useTimeline } from './playback.ts';
import { Stage } from './Stage.tsx';

// ask, hand out, sleep with the list open, wake as all are back, fix, test, done with the diff open (held)
const STEPS = [1500, 3400, 3000, 3600, 1900, 2000, 6000] as const;

/* What the turn after the sleep did so far, per step. */
const TURN_COUNTS: Readonly<Record<number, string>> = { 4: '3 steps', 5: '4 steps', 6: '4 steps' };

const WIDTH = 982;
const HEIGHT = 752;
const HALF = (WIDTH - 1) / 2;

/* What a phone shows: the work alone, one cell wide. */
const PART = 400;
const CROP: Rect = { x: 249, y: 47, w: PART, h: HEIGHT };

const DIFF: readonly DiffLine[] = [
    { old: 1, now: 1, text: "import { db } from './db';" },
    { old: 2, now: 2, text: '' },
    { old: 3, text: 'async function cartOf(session: Session) {' },
    { old: 4, text: '    return session.cart;' },
    { now: 3, text: 'async function cartOf(userId: string) {' },
    { now: 4, text: '    return db.carts.findByUser(userId);' },
    { old: 5, now: 5, text: '}' },
    { old: 6, now: 6, text: '' },
    { old: 7, now: 7, text: 'async function saveCart(cart: Cart) {' },
    { old: 8, text: '    session.cart = cart;' },
    { now: 8, text: '    await db.carts.save(cart.userId, cart);' },
    { old: 9, now: 9, text: '}' }
];

function rowsOf(step: number): (SidebarRow | 'separator')[] {
    const done = step >= 6;

    return [
        { id: 'empty-carts', name: 'Empty carts after login', icon: 'claude', selected: true, status: done ? 'idle' : 'running', done },
        { id: 'checkout-copy', name: 'Checkout copy', icon: 'claude', status: 'needs-you' },
        { id: 'shipping', name: 'Shipping estimates', icon: 'codex', status: step >= 3 ? 'idle' : 'running', done: step >= 3 },
        { id: 'search', name: 'Slow product search', icon: 'codex', status: 'running' },
        { id: 'emails', name: 'Receipt emails', icon: 'claude', status: 'idle', done: true },
        { id: 'vite', name: 'Upgrade to Vite 7', icon: 'codex', status: 'idle', done: true },
        { id: 'a11y', name: 'Keyboard in the menu', icon: 'claude', status: 'idle' },
        'separator',
        { id: 'cart-page', name: 'Saved carts page', icon: SwatchBook },
        'separator',
        { id: 'dev-server', name: 'dev server', icon: Terminal, status: 'running' },
        { id: 'logs', name: 'logs', icon: Terminal }
    ];
}

/** The app as it looks in daily use: a chat that hands work to three others, and the chats beside it in the sidebar. */
export function Film() {
    return (
        <div className="-mx-5 text-left sm:mx-0">
            <Stage
                width={1280}
                height={800}
                crop={CROP}
                label="The Ruimte window. The sidebar lists seven chats of Claude and Codex, one of them waiting for the person, and a terminal with the dev server. In the open chat a person reports that carts are empty after logging in. The agent gives the search to Codex, a check in the browser to Grok and a look for the same mistake to a second Claude, and its turn ends. A pill over the composer counts the sub-agents that are done, with a list of them. Once all three are, the chat goes on by itself, fixes the bug with what they found and runs the tests. The turn folds to its answer and the files it changed, with the diff open beside it."
            >
                <Body />
            </Stage>
        </div>
    );
}

function Body() {
    const step = useTimeline(STEPS);
    const narrow = useNarrow();
    const split = step >= 6;
    const full = narrow ? PART : WIDTH;
    const chat = split && !narrow ? HALF : full;

    return (
        <AppWindow
            sidebar={<Sidebar waiting={[{ id: 'waiting', name: 'Checkout copy', icon: 'claude', status: 'needs-you' }]} rows={rowsOf(step)} />}
            toolbar={<TopRow view={split ? undefined : { icon: 'claude', name: 'Empty carts after login' }} />}
            rail={<Rail />}
        >
            <div className="absolute inset-0 overflow-hidden bg-border">
                <Cell x={narrow && split ? -PART : 0} width={chat}>
                    {split && !narrow && <CellToolbar icon="claude" name="Empty carts after login" focused={false} />}
                    <Thread step={step} />
                </Cell>
                <Cell x={split ? (narrow ? 0 : HALF + 1) : full} width={narrow ? PART : HALF}>
                    <CellToolbar icon={FileCode2} name="cart.ts" focused />
                    <div className="pt-3 font-mono text-[13px] leading-[22px]">
                        <DiffLines lines={DIFF} narrow={narrow} />
                    </div>
                </Cell>
            </div>
        </AppWindow>
    );
}

function Cell({ x, width, children }: { readonly x: number; readonly width: number; readonly children: ReactNode }) {
    return (
        <motion.div
            className="absolute top-0 flex flex-col overflow-hidden bg-surface"
            style={{ height: HEIGHT }}
            initial={false}
            animate={{ left: x, width }}
            transition={{ duration: 0.6, ease: EASE }}
        >
            {children}
        </motion.div>
    );
}

function Thread({ step }: { readonly step: number }) {
    const seconds = useTicks(3, 1000, step >= 1 && step < 3);
    const wokenSeconds = useTicks(2, 1000, step >= 3 && step < 6);
    const done = step >= 6;

    const agents: readonly Subagent[] = [
        { title: 'Find where the cart is lost', state: step < 3 ? 'running' : 'done', time: `${seconds}s` },
        { title: 'Repeat it in the browser', state: step < 2 ? 'running' : 'done', time: `${seconds}s` },
        { title: 'Look for the same mistake', state: step < 3 ? 'running' : 'done', time: `${seconds}s` }
    ];

    return (
        <>
            <div className="mx-auto flex min-h-0 w-full max-w-[768px] grow flex-col gap-4 overflow-hidden px-6 pt-6">
                <UserBubble>Customers say their cart is empty after they log in again. Find out why and fix it.</UserBubble>
                {step >= 1 && (
                    <TurnHeader seconds={step >= 2 ? 6 : seconds} state={step >= 2 ? 'done' : 'working'} counts={step >= 2 ? '3 tasks' : undefined} />
                )}
                <AssistantText
                    shown={step >= 1}
                    text="I'm giving three agents a part each: find the place where the cart gets lost, repeat it in the browser, and look for the same mistake elsewhere."
                />
                <div className="empty:hidden">
                    <Reveal shown={step >= 1} delay={1}>
                        <TaskRow
                            cli="codex"
                            title="Find where the cart is lost"
                            model="GPT-6.2 Sol"
                            running={step < 3}
                            time={step < 3 ? `${seconds}s` : '1m 12s'}
                        />
                    </Reveal>
                    <Reveal shown={step >= 1} delay={1.3}>
                        <TaskRow cli="grok" title="Repeat it in the browser" model="Grok 4.7" running={step < 2} time={step < 2 ? `${seconds}s` : '48s'} />
                    </Reveal>
                    <Reveal shown={step >= 1} delay={1.6}>
                        <TaskRow
                            cli="claude"
                            title="Look for the same mistake"
                            model="Sonnet 5.6"
                            running={step < 3}
                            time={step < 3 ? `${seconds}s` : '1m 40s'}
                        />
                    </Reveal>
                </div>
                <Reveal shown={step >= 3} className="mt-3 flex flex-col gap-3">
                    <WentOn>Continued, 3 tasks are done</WentOn>
                    <TurnHeader seconds={done ? 62 : wokenSeconds} state={done ? 'done' : 'working'} counts={TURN_COUNTS[step]} />
                </Reveal>
                <AssistantText
                    shown={step >= 3 && !done}
                    text="The cart lives in the session, which logging out clears, and the delivery address does too. I'll keep both with the account."
                />
                {(step === 4 || step === 5) && (
                    <ToolGroup
                        tool="read"
                        summary={step === 4 ? '1 file, 2 files edited' : '1 file, 2 files edited, 1 command'}
                        running={step === 4 ? 'src/checkout.ts' : 'bun test src/cart src/checkout'}
                    />
                )}
                <AssistantText shown={done} text="Fixed, and the tests pass. A cart and an address now survive a logout, on any device." />
                <Reveal shown={done} delay={1}>
                    <ChangedFiles paths={['src/cart.ts', 'src/checkout.ts']} added={7} removed={5} />
                </Reveal>
            </div>
            <div className="relative mx-auto w-full max-w-[800px] px-4 pt-2 pb-4">
                <Reveal shown={step >= 1} delay={1.6} className="mb-3">
                    <SubagentPill agents={agents} />
                </Reveal>
                <Reveal shown={step === 2} delay={0.5} className="absolute bottom-full left-4 mb-0.5">
                    <SubagentList agents={agents} />
                </Reveal>
                <Composer working={step === 1 || (step >= 3 && !done)} />
            </div>
        </>
    );
}
