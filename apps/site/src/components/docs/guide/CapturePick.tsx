'use client';

import { Camera, Hash, Square, StickyNote, Video } from 'lucide-react';
import { motion } from 'motion/react';
import { BrowserBody } from '../../app/bodies.tsx';
import { CanvasNode } from '../../app/canvas.tsx';
import { AppWindow, Rail, Sidebar, TopRow } from '../../app/chrome.tsx';
import { Button } from '../../app/primitives.tsx';
import { EASE, useTimeline } from '../../film/playback.ts';
import { Stage } from '../../film/Stage.tsx';

const STEPS = [1800, 2400, 4200] as const;
const NOTE = { x: 32, y: 190, w: 220, h: 150 };
const BROWSER = { x: 280, y: 150, w: 360, h: 280 };
// Where the canvas stands in the window, so the picker's mark lies over a node: the sidebar and the bar above it.
const CANVAS = { x: 249, y: 47 };

/* The capture button in the rail opens the picker: point at the browser node, start recording, and the rail keeps the time. */
export function CapturePick() {
    return (
        <Stage
            width={960}
            height={520}
            label="The capture button in the rail opens the picker. The pointer marks the window, then a browser node on the canvas. A recording of the node starts, and the rail shows a red dot with the time."
        >
            <CapturePickScene />
        </Stage>
    );
}

function Mark({ x, y, w, h, label }: { readonly x: number; readonly y: number; readonly w: number; readonly h: number; readonly label: string }) {
    return (
        <motion.div
            className="pointer-events-none absolute flex items-center justify-center rounded-md border-2 border-accent bg-accent-soft/40"
            initial={false}
            animate={{ left: x, top: y, width: w, height: h }}
            transition={{ duration: 0.35, ease: EASE }}
        >
            <span className="rounded-md bg-accent px-2 py-0.5 text-xs whitespace-nowrap text-accent-text">{label}</span>
        </motion.div>
    );
}

function CapturePickScene() {
    const step = useTimeline(STEPS);
    const recording = step === 2;
    const onNode = step >= 1;

    return (
        <div className="absolute inset-0">
            <AppWindow
                sidebar={
                    <Sidebar
                        waiting={[]}
                        rows={[
                            { id: 'checkout', name: 'Checkout', icon: Hash, selected: true },
                            { id: 'brief', name: 'Brief', icon: StickyNote, nested: true }
                        ]}
                    />
                }
                toolbar={<TopRow view={{ icon: Hash, name: 'Checkout' }} />}
                rail={<Rail capture={recording ? { time: '0:04' } : 'open'} />}
            >
                <div className="canvas-dots absolute inset-0 overflow-hidden">
                    <CanvasNode rect={NOTE} kind="note" title="Brief">
                        <div className="px-3 py-2.5 text-[14px] leading-[21px] text-text">Show the saved cart in the release video.</div>
                    </CanvasNode>
                    <CanvasNode rect={BROWSER} kind="browser" title="Cart">
                        <BrowserBody url="localhost:5173/cart">
                            <div className="space-y-2.5 bg-white p-4 text-[12px] text-[#18181b]">
                                <div className="text-[16px] font-semibold">Your cart</div>
                                <div className="flex justify-between border-b border-[#e4e4e7] pb-2">
                                    <span>Walking shoes</span>
                                    <span>€89</span>
                                </div>
                                <div className="h-7 rounded-md bg-[#18181b] text-center leading-7 font-medium text-white">Checkout</div>
                            </div>
                        </BrowserBody>
                    </CanvasNode>
                </div>
            </AppWindow>
            {!recording && (
                <div className="absolute inset-0 z-10 rounded-[12px] bg-black/10">
                    {onNode ? (
                        <Mark x={CANVAS.x + BROWSER.x} y={CANVAS.y + BROWSER.y} w={BROWSER.w} h={BROWSER.h} label="Cart" />
                    ) : (
                        <Mark x={0} y={0} w={960} h={520} label="This window" />
                    )}
                    <div className="absolute top-14 left-1/2 flex w-[560px] -translate-x-1/2 flex-col gap-2 rounded-lg border border-border bg-surface-raised p-3 text-sm text-text shadow-float">
                        <div className="flex items-center gap-2">
                            <span className="flex rounded-md bg-surface-sunken p-0.5 text-xs">
                                <span className="flex items-center gap-1 rounded px-2 py-1 text-text-muted">
                                    <Camera size={12} /> Screenshot
                                </span>
                                <span className="flex items-center gap-1 rounded bg-surface px-2 py-1 shadow-sm">
                                    <Video size={12} /> Recording
                                </span>
                            </span>
                            <span className="grow" />
                            <Button variant="secondary">Cancel</Button>
                            <Button variant="primary">Start recording</Button>
                        </div>
                        <p className="text-text-muted">Point at the window, a view or a node. Click or press Enter to confirm, Escape to cancel.</p>
                    </div>
                </div>
            )}
            {recording && (
                <div className="absolute top-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 rounded-full border border-border bg-surface-raised px-3 py-1.5 text-xs text-text shadow-float">
                    <span className="size-2 rounded-full bg-status-error" />
                    <span className="tabular-nums">0:04</span>
                    <span className="text-text-muted">Cart</span>
                    <Square size={12} />
                </div>
            )}
        </div>
    );
}
