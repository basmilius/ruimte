'use client';

import { Hash, Terminal } from 'lucide-react';
import { CanvasNode } from '../../app/canvas.tsx';
import { AssistantText, PromptDrawer, PromptStack, QuestionCard, TurnHeader } from '../../app/chat.tsx';
import { AppWindow, Dock, Rail, Sidebar, type SidebarRow, TopRow } from '../../app/chrome.tsx';
import { useTimeline } from '../../film/playback.ts';
import { Stage } from '../../film/Stage.tsx';

const STEPS = [1800, 2000, 400, 4200] as const;
const CHOICES = [{ label: 'Keep for 30 days' }, { label: 'Clear on sign-out' }] as const;

/*
 * The Needs you section of `sidebar/Sidebar.tsx`: a node row per waiting agent (`NodeRow` in `SidebarListRows.tsx`),
 * with the name of its view in faint text, oldest first. The two others wait in other views of the project.
 */
const OTHERS: readonly SidebarRow[] = [
    { id: 'release', name: 'Release', icon: 'claude', view: 'Ship', status: 'needs-you' },
    { id: 'docs', name: 'Claude Code', icon: Terminal, view: 'Docs', status: 'needs-you' }
];

/* What waits on you, in the sidebar's Needs you section and the dock's count, with a question of this canvas answered in its prompt stack. */
export function NeedsYou() {
    return (
        <Stage
            width={960}
            height={600}
            label="Three agents wait, listed under Needs you in the sidebar and counted in the dock. The question of the one on this canvas shows in the stack above the dock. You pick Keep for 30 days and click Answer; the agent works again and leaves the list."
        >
            <NeedsYouScene />
        </Stage>
    );
}

function NeedsYouScene() {
    const step = useTimeline(STEPS);
    const answered = step === 3;
    const carts: SidebarRow = { id: 'carts', name: 'Saved carts', icon: 'claude', view: 'Checkout', status: 'needs-you' };
    const waiting = answered ? OTHERS : [carts, ...OTHERS];

    return (
        <div className="absolute inset-0">
            <AppWindow
                sidebar={
                    <Sidebar
                        waiting={waiting}
                        rows={[
                            { id: 'checkout', name: 'Checkout', icon: Hash, selected: true },
                            { id: 'carts-node', name: 'Saved carts', icon: 'claude', nested: true, status: answered ? 'running' : 'needs-you' },
                            { id: 'ship', name: 'Ship', icon: Hash },
                            { id: 'docs-view', name: 'Docs', icon: Hash }
                        ]}
                    />
                }
                toolbar={<TopRow view={{ icon: Hash, name: 'Checkout' }} />}
                rail={<Rail />}
            >
                <div className="canvas-dots absolute inset-0 overflow-hidden">
                    <CanvasNode rect={{ x: 40, y: 28, w: 420, h: 150 }} kind="chat" agent title="Saved carts" status={answered ? 'running' : 'needs-you'}>
                        <div className="flex flex-col gap-3 px-4 py-3">
                            <TurnHeader
                                seconds={answered ? 48 : 4}
                                state={answered ? 'working' : 'waiting'}
                                counts={answered ? '3 steps · 1 question' : '3 steps'}
                            />
                            <AssistantText shown text="The cart now survives sign-in. How long should it stay?" />
                        </div>
                    </CanvasNode>
                    {/* `canvas/PromptStack.tsx`: the canvas's prompts above the dock, at most `max-w-xl` wide. */}
                    <PromptDrawer shown={!answered} width={576} inset="px-6">
                        <PromptStack title="Saved carts" meta="Claude Code · chat · 12:04">
                            <QuestionCard question="How long should a saved cart stay?" choices={CHOICES} picked={step >= 1} pressed={step === 2} />
                        </PromptStack>
                    </PromptDrawer>
                    <div className="absolute inset-x-0 bottom-4 flex justify-center">
                        <Dock waiting={waiting.length} working={answered ? 1 : 0} />
                    </div>
                </div>
            </AppWindow>
        </div>
    );
}
