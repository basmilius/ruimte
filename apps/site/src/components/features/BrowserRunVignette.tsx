'use client';

import { Hash, LoaderCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import { AssistantText, Composer, UserBubble } from '../app/chat.tsx';
import { Button, Reveal, Typed } from '../app/primitives.tsx';
import { GuideWindow } from '../docs/guide/parts.tsx';
import { useTicks, useTimeline } from '../film/playback.ts';
import { Stage } from '../film/Stage.tsx';

// open, email, password, sign in, the phone falls behind, done (held)
const STEPS = [1500, 2300, 1900, 1500, 1500, 4600] as const;

/* The step of the card's head line and the lines under it, in the words of `browser-runs.steps.*`. */
const NOW = ['Opening localhost:3000/login', 'Filling Email', 'Filling Password', 'Clicking "Sign in"', 'Waiting for "Saved carts"'] as const;
const LINES = ['Opened localhost:3000/login', 'Filled Email', 'Filled Password', 'Clicked "Sign in"', 'Waited for "Saved carts"'] as const;

/* An agent signs in to the shop it changed, in a wide and in a narrow window at once. */
export function BrowserRunVignette() {
    return (
        <Stage
            width={960}
            height={600}
            label="An AI chat as a view. The agent tries the sign-in page of a shop in two browsers of its own, one as wide as a desktop and one as narrow as a phone. The card in the chat shows both pages while the agent fills in the form and signs in, with the step it is at, Pause and Stop. When it is done, the card shows the last pictures and the agent says that both sizes work."
        >
            <BrowserRunScene />
        </Stage>
    );
}

function BrowserRunScene() {
    const step = useTimeline(STEPS);
    const done = step === 5;

    return (
        <GuideWindow
            view={{ icon: 'claude', name: 'Sign-in page' }}
            rows={[
                { id: 'checkout', name: 'Checkout', icon: Hash },
                { id: 'chat', name: 'Sign-in page', icon: 'claude', status: done ? 'idle' : 'running' }
            ]}
            selected="chat"
        >
            <div className="absolute inset-0 flex flex-col bg-surface">
                <div className="mx-auto flex min-h-0 w-full max-w-[560px] grow flex-col gap-3 overflow-hidden pt-6">
                    <UserBubble>Check that signing in still works, also on a phone.</UserBubble>
                    <RunCard step={step} done={done} />
                    <AssistantText shown={done} text="Signing in works at both sizes, and the saved carts show right after it." />
                </div>
                <div className="mx-auto w-full max-w-[600px] px-4 pb-5">
                    <Composer working={!done} />
                </div>
            </div>
        </GuideWindow>
    );
}

// The card follows `chat/BrowserRunCard.tsx`.
function RunCard({ step, done }: { readonly step: number; readonly done: boolean }) {
    const seconds = useTicks(1, 1000, !done);
    const lines = done ? LINES.slice(-1) : LINES.slice(Math.max(0, step - 3), step);

    return (
        <div className="flex flex-col gap-1 rounded-lg bg-surface-raised p-2.5 text-[12px] leading-4 text-text-muted">
            <div className="flex items-start gap-2 leading-5">
                {!done && (
                    <span className="grid size-5 shrink-0 place-items-center">
                        <LoaderCircle size={14} strokeWidth={1.75} className="animate-spin text-status-running" />
                    </span>
                )}
                <span className="shrink-0 font-medium text-text">{done ? 'localhost:3000/carts' : 'localhost:3000/login'}</span>
                <span className="min-w-0 grow truncate">{done ? '5 steps' : NOW[step]}</span>
                {!done && <span className="shrink-0 tabular-nums">{seconds}s</span>}
            </div>
            <div className="my-1 grid grid-cols-2 gap-2">
                <Tile label="Chrome" count={Math.min(step, 5)}>
                    <div className="h-full bg-white">
                        <ShopPage step={step} />
                    </div>
                </Tile>
                <Tile label="Chrome 390×844" count={done ? 5 : Math.max(0, step - 1)}>
                    <div className="mx-auto h-full w-[67px] overflow-hidden bg-white">
                        <ShopPage step={done ? 5 : step - 1} narrow />
                    </div>
                </Tile>
            </div>
            {lines.map((line) => (
                <p key={line}>{line}</p>
            ))}
            <Reveal shown={!done}>
                <div className="mt-1 flex gap-1.5">
                    <Button size="xs" variant="secondary">
                        Pause
                    </Button>
                    <Button size="xs" variant="secondary">
                        <span className="text-status-error">Stop</span>
                    </Button>
                </div>
            </Reveal>
        </div>
    );
}

function Tile({ label, count, children }: { readonly label: string; readonly count: number; readonly children: ReactNode }) {
    return (
        <div className="flex min-w-0 flex-col gap-1">
            <div className="h-36 overflow-hidden rounded-md bg-surface-sunken">{children}</div>
            <span className="flex items-baseline gap-1.5">
                <span className="truncate">{label}</span>
                <span className="tabular-nums">{count}/5</span>
            </span>
        </div>
    );
}

/* The shop's own page, at the size it has in a tile. */
function ShopPage({ step, narrow = false }: { readonly step: number; readonly narrow?: boolean }) {
    if (step >= 4) {
        return (
            <div className={`flex flex-col text-[#1c1c1f] ${narrow ? 'gap-1 p-1.5' : 'gap-2 px-8 py-4'}`}>
                <span className={`font-semibold ${narrow ? 'text-[7px] leading-[10px]' : 'text-[12px] leading-4'}`}>Saved carts</span>
                {['Weekend', 'Office', 'Birthday'].map((cart) => (
                    <span
                        key={cart}
                        className={`flex items-center justify-between rounded border border-black/10 ${narrow ? 'px-1 py-0.5 text-[5px] leading-[8px]' : 'px-2 py-1 text-[9px] leading-3'}`}
                    >
                        {cart}
                        <span className="text-[#0b6bcb]">Restore</span>
                    </span>
                ))}
            </div>
        );
    }

    const text = narrow ? 'text-[5px] leading-[7px]' : 'text-[8px] leading-[11px]';
    const field = `block rounded border border-black/20 px-1 ${narrow ? 'h-[11px] text-[5px] leading-[9px]' : 'h-4 text-[8px] leading-[14px]'}`;

    return (
        <div className={`mx-auto flex flex-col text-[#1c1c1f] ${narrow ? 'gap-1 p-1.5 pt-4' : 'w-[130px] gap-1.5 pt-4'}`}>
            <span className={`font-semibold ${narrow ? 'text-[7px] leading-[10px]' : 'text-[12px] leading-4'}`}>Sign in</span>
            <span className={text}>
                Email
                <span className={field}>
                    <Typed shown={step >= 1} speed={60} text="ada@example.com" />
                </span>
            </span>
            <span className={text}>
                Password
                <span className={field}>
                    <Typed shown={step >= 2} speed={90} text="••••••••••" />
                </span>
            </span>
            <span className={`rounded bg-[#0b6bcb] text-center text-white ${text} ${narrow ? 'py-0.5' : 'mt-0.5 py-1'} ${step === 3 ? 'opacity-70' : ''}`}>
                Sign in
            </span>
        </div>
    );
}
