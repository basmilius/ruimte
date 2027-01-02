'use client';

import { Smartphone } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import Link from 'next/link';
import { AssistantText, ChangedFiles, Composer, ToolRow, TurnHeader, UserBubble } from '../app/chat.tsx';
import { CellToolbar } from '../app/chrome.tsx';
import { IPHONE } from '../app/iphone-size.ts';
import { IPhone } from '../app/iphone.tsx';
import { Reveal } from '../app/primitives.tsx';
import { useTimeline } from '../film/playback.ts';
import { Stage } from '../film/Stage.tsx';
import { TEXT_LINK } from './Section.tsx';
import { SavedCartsPage } from './shop.tsx';

// build, take a picture, say what broke, edit, take another picture, done (held)
const STEPS = [1500, 2400, 3200, 1900, 2000, 5000] as const;

const PHONE_SCALE = 0.68;

/** An agent that opens what it built and looks at it. */
export function Checks() {
    return (
        <div className="border-t border-border">
            <section className="mx-auto grid max-w-[1440px] items-center gap-x-14 gap-y-12 px-5 py-20 sm:px-8 sm:py-28 lg:grid-cols-[minmax(0,1fr)_minmax(0,3.2fr)]">
                <div>
                    <h2 className="font-display text-[36px] leading-[1.06] font-medium tracking-[-0.038em] sm:text-[42px]">It looks at its own work</h2>
                    <p className="mt-6 max-w-[48ch] text-[17px] leading-relaxed text-text-muted">
                        An agent opens the page in an iOS simulator, takes a picture and sees that the button is gone. It fixes that and looks again, before it
                        says it is done.
                    </p>
                    <p className="mt-4 max-w-[48ch] text-[17px] leading-relaxed text-text-muted">
                        It can do the same in{' '}
                        <Link href="/docs/guide/agent-browsers" className={TEXT_LINK}>
                            a browser
                        </Link>
                        , in{' '}
                        <Link href="/docs/guide/browsers-and-devices" className={TEXT_LINK}>
                            an Android emulator
                        </Link>
                        , and in{' '}
                        <Link href="/docs/guide/computer-use" className={TEXT_LINK}>
                            the other apps on your Mac
                        </Link>
                        , with a cursor of its own.
                    </p>
                </div>
                <div className="-mx-5 overflow-hidden border-y border-border sm:mx-0 sm:rounded-picture sm:border">
                    <Stage
                        width={940}
                        height={712}
                        crop={{ x: 501, y: 41, w: 400, h: 671 }}
                        label="A chat beside an iPhone simulator. The agent takes a picture of the saved carts page, sees that the Restore buttons fall off the screen, edits the row and takes another picture, on which every button is back. Then the turn folds to its answer and the two files it changed."
                    >
                        <Scene />
                    </Stage>
                </div>
            </section>
        </div>
    );
}

function Scene() {
    const step = useTimeline(STEPS);
    const shooting = step === 1 || step === 4;
    const done = step === 5;

    return (
        <div className="absolute inset-0 flex bg-border">
            <div className="flex w-[460px] shrink-0 flex-col bg-surface">
                <CellToolbar icon="codex" name="Saved carts page" focused />
                <div className="flex min-h-0 grow flex-col gap-4 overflow-hidden px-5 pt-5">
                    <UserBubble>Build the saved carts page and check it on a phone.</UserBubble>
                    <TurnHeader
                        seconds={done ? 96 : 41 + step * 9}
                        state={done ? 'done' : 'working'}
                        counts={['1 step', '2 steps', '2 steps', '3 steps', '4 steps', '4 steps'][step]}
                    />
                    {!done && (
                        <>
                            <ToolRow tool="edit" detail="src/SavedCarts.tsx" changed={{ added: 64, removed: 0 }} live={step === 0} />
                            <AssistantText shown={step >= 1} text="The page is up. Now a look on a phone." />
                            <Reveal shown={step >= 1} delay={0.4}>
                                <ToolRow tool="ruimte" part="Device" detail="shot iPhone 18 Pro" live={step === 1} />
                            </Reveal>
                            <AssistantText
                                shown={step >= 2}
                                text="The Restore buttons fall off the right side of the screen. The name in each row is too wide. I'll let it shrink."
                            />
                            <Reveal shown={step >= 3}>
                                <ToolRow tool="edit" detail="src/CartRow.tsx" changed={{ added: 2, removed: 1 }} live={step === 3} />
                            </Reveal>
                            <AssistantText shown={step >= 4} text="One more look." />
                            <Reveal shown={step >= 4} delay={0.2}>
                                <ToolRow tool="ruimte" part="Device" detail="shot iPhone 18 Pro" live={step === 4} />
                            </Reveal>
                        </>
                    )}
                    <AssistantText
                        shown={done}
                        text="The saved carts page is done. The buttons fell off a phone's screen at first. Every row fits now, with all three in view."
                    />
                    <Reveal shown={done} delay={1.4}>
                        <ChangedFiles paths={['src/SavedCarts.tsx', 'src/CartRow.tsx']} added={66} removed={1} />
                    </Reveal>
                </div>
                <div className="px-3 pt-2 pb-3">
                    <Composer cli="codex" model="GPT-6.2 Sol" working={!done} />
                </div>
            </div>
            <div className="ml-px flex min-w-0 grow flex-col bg-surface">
                <CellToolbar icon={Smartphone} name="iPhone 18 Pro" focused={false} />
                <div className="grid min-h-0 grow place-items-center bg-surface-sunken">
                    <div style={{ width: IPHONE.w * PHONE_SCALE, height: IPHONE.h * PHONE_SCALE }}>
                        <div className="origin-top-left" style={{ width: IPHONE.w, transform: `scale(${PHONE_SCALE})` }}>
                            <IPhone light>
                                <SavedCartsPage broken={step < 4} />
                                <AnimatePresence>
                                    {shooting && (
                                        <motion.span
                                            key={step}
                                            className="absolute inset-0 bg-white"
                                            initial={{ opacity: 0 }}
                                            animate={{ opacity: [0, 0.75, 0] }}
                                            exit={{ opacity: 0 }}
                                            transition={{ duration: 0.7, delay: 0.7 }}
                                        />
                                    )}
                                </AnimatePresence>
                            </IPhone>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}
