'use client';

import type { ReactNode } from 'react';
import { NoteText, TerminalBody } from '../app/bodies.tsx';
import { type AgentStatus, CanvasEdge, CanvasNode, type Cli, CliMark } from '../app/canvas.tsx';
import { AssistantText, ToolRow, TurnHeader } from '../app/chat.tsx';
import type { Rect } from '../app/edge-route.ts';
import { Scaled } from '../film/Stage.tsx';
import { SavedCartsPage } from './shop.tsx';

const NOTE: Rect = { x: 28, y: 36, w: 212, h: 128 };
const TERMINAL: Rect = { x: 28, y: 300, w: 212, h: 150 };
const PAGE: Rect = { x: 288, y: 28, w: 312, h: 156 };
const API: Rect = { x: 288, y: 290, w: 312, h: 156 };
const DEVICE: Rect = { x: 652, y: 40, w: 190, h: 394 };

/** A canvas at rest: a note, a terminal and a simulator linked to the two chats that work with them. */
export function CanvasScene() {
    return (
        <div className="-mx-5 overflow-hidden border-y border-border sm:mx-0 sm:rounded-picture sm:border">
            <Scaled
                width={870}
                height={484}
                crop={{ x: 264, y: 0, w: 606, h: 484 }}
                label="A canvas with a note and a terminal linked to two chats, the chats linked to each other, and one of them linked to an iPhone simulator."
            >
                <div className="canvas-dots absolute inset-0 overflow-hidden">
                    <CanvasEdge from={NOTE} to={PAGE} />
                    <CanvasEdge from={TERMINAL} to={API} />
                    <CanvasEdge from={API} to={PAGE} />
                    <CanvasEdge from={DEVICE} to={PAGE} />
                    <CanvasNode rect={NOTE} kind="note" title="Brief">
                        <NoteText>Keep a cart for 30 days, also for guests.</NoteText>
                    </CanvasNode>
                    <CanvasNode rect={TERMINAL} kind="terminal" title="dev server">
                        <TerminalBody>
                            <span className="text-ansi-green">~/acme-web</span> <span className="text-term-dim">$</span> bun dev{'\n\n'}
                            <span className="text-ansi-green">➜</span> <span className="text-ansi-cyan">localhost:5173</span>
                            {'\n\n'}GET /api/cart <span className="text-ansi-green">200</span>
                        </TerminalBody>
                    </CanvasNode>
                    <Chat rect={PAGE} cli="codex" title="Saved carts page" status="running" seconds={41} counts="1 step">
                        <ToolRow tool="edit" detail="src/SavedCarts.tsx" live />
                    </Chat>
                    <Chat rect={API} cli="claude" title="Empty carts after login" status="idle" seconds={62} counts="4 steps">
                        <AssistantText shown text="Fixed, and the tests pass. A cart now survives a logout." />
                    </Chat>
                    <CanvasNode rect={DEVICE} kind="device" title="iPhone 18 Pro">
                        <div className="absolute inset-0 overflow-hidden bg-[#faf8f4]">
                            <div className="relative h-[874px] w-[402px] origin-top-left scale-[0.468]">
                                <SavedCartsPage />
                            </div>
                        </div>
                    </CanvasNode>
                </div>
            </Scaled>
        </div>
    );
}

function Chat({
    rect,
    cli,
    title,
    status,
    seconds,
    counts,
    children
}: {
    readonly rect: Rect;
    readonly cli: Cli;
    readonly title: string;
    readonly status: AgentStatus;
    readonly seconds: number;
    readonly counts: string;
    readonly children: ReactNode;
}) {
    return (
        <CanvasNode rect={rect} kind="chat" mark={<CliMark cli={cli} />} title={title} status={status}>
            <div className="flex flex-col gap-2.5 px-4 pt-4">
                <TurnHeader seconds={seconds} state={status === 'running' ? 'working' : 'done'} counts={counts} />
                {children}
            </div>
        </CanvasNode>
    );
}
