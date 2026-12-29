'use client';

import { useRef } from 'react';
import { type Cli, CliMark } from '../app/canvas.tsx';
import { Reveal } from '../app/primitives.tsx';
import { AgentStateMark, SubagentPill } from '../app/subagents.tsx';
import { PlaybackContext, useStagePlayback, useTimeline } from '../film/playback.ts';

// all run, then each comes back, then what the chat makes of it (held)
const STEPS = [2200, 2000, 2000, 1800, 6500] as const;

const TASKS: readonly {
    readonly cli: Cli;
    readonly model: string;
    readonly title: string;
    readonly asked: string;
    readonly result: string;
    readonly time: string;
    readonly doneAt: number;
}[] = [
    {
        cli: 'codex',
        model: 'GPT-6.2 Sol',
        title: 'Find where the cart is lost',
        asked: 'Follow the cart from logout to the next login. Name the file and the line.',
        result: 'src/cart.ts, line 4. The cart lives in the session, and logging out clears it.',
        time: '1m 12s',
        doneAt: 2
    },
    {
        cli: 'grok',
        model: 'Grok 4.7',
        title: 'Repeat it in the browser',
        asked: 'Add two mugs, log out, log in and say what the cart holds.',
        result: 'It is empty every time. A guest who logs in loses the cart as well.',
        time: '48s',
        doneAt: 1
    },
    {
        cli: 'claude',
        model: 'Sonnet 5.6',
        title: 'Look for the same mistake',
        asked: 'Find other places that keep something of a customer in the session.',
        result: 'One more. The delivery address in src/checkout.ts goes the same way.',
        time: '1m 40s',
        doneAt: 3
    }
];

/** Three tasks a chat gave away: what it asked, what came back and what it does with that. */
export function Handoff() {
    const ref = useRef<HTMLDivElement>(null);
    const playback = useStagePlayback(ref);

    return (
        <div ref={ref} className="mt-14 sm:mt-20">
            <PlaybackContext value={playback}>
                <Tasks />
            </PlaybackContext>
        </div>
    );
}

function Tasks() {
    const step = useTimeline(STEPS);
    const all = step >= 4;

    return (
        <>
            <ul>
                {TASKS.map(({ cli, model, title, asked, result, time, doneAt }) => {
                    const done = step >= doneAt;

                    return (
                        <li
                            key={title}
                            className="grid gap-x-10 gap-y-4 border-t border-border py-7 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1.1fr)]"
                        >
                            <div className="flex gap-4">
                                <span className="mt-1 text-text">
                                    <CliMark cli={cli} size={20} />
                                </span>
                                <div className="min-w-0 grow">
                                    <h3 className="text-[20px] leading-7 font-medium tracking-[-0.015em] text-text">{title}</h3>
                                    <p className="mt-1 flex items-center gap-2 font-mono text-[14px] text-text-muted">
                                        {model}
                                        <span aria-hidden>·</span>
                                        <AgentStateMark state={done ? 'done' : 'running'} />
                                        {done ? `Done in ${time}` : 'Running'}
                                    </p>
                                </div>
                            </div>
                            <p className="pl-9 text-[16px] leading-relaxed text-text-muted lg:pl-0">{asked}</p>
                            <p className={`pl-9 text-[16px] leading-relaxed text-text transition-opacity duration-500 lg:pl-0 ${done ? '' : 'opacity-0'}`}>
                                {result}
                            </p>
                        </li>
                    );
                })}
            </ul>
            <div className="grid gap-x-10 gap-y-4 border-t border-text py-7 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1.1fr)]">
                <div className="flex gap-4">
                    <span className="mt-1 text-text">
                        <CliMark cli="claude" size={20} />
                    </span>
                    <div>
                        <h3 className="text-[20px] leading-7 font-medium tracking-[-0.015em] text-text">The chat that asked</h3>
                        <p className="mt-1 font-mono text-[14px] text-text-muted">Opus 5.6</p>
                    </div>
                </div>
                <div className="relative pl-9 lg:col-span-2 lg:pl-0">
                    <p className={`max-w-[60ch] text-[20px] leading-[1.45] text-text transition-opacity duration-500 ${all ? '' : 'opacity-0'}`}>
                        Keeps the cart and the address with the account, takes over a guest's cart at login, and adds a test for each.
                    </p>
                    <Reveal shown={!all} y={0} className="absolute top-0">
                        <SubagentPill agents={TASKS.map(({ title, time, doneAt }) => ({ title, time, state: step >= doneAt ? 'done' : 'running' }))} />
                    </Reveal>
                </div>
            </div>
        </>
    );
}
