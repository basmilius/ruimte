'use client';

import { Hash, Terminal } from 'lucide-react';
import { ApprovalCard, AssistantText, ChangedFiles, Composer, ToolGroup, ToolRow, TurnHeader, UserBubble } from '../../app/chat.tsx';
import { AppWindow, Rail, Sidebar, TopRow } from '../../app/chrome.tsx';
import { Reveal } from '../../app/primitives.tsx';
import { useTimeline } from '../../film/playback.ts';
import { Stage } from '../../film/Stage.tsx';

const STEPS = [1400, 2200, 2600, 400, 3600] as const;

/* A chat view: the agent works, asks to run a command inside the composer, the person allows it and the agent goes on. */
export function ChatApproval() {
    return (
        <Stage
            width={960}
            height={600}
            label="An AI chat as a view. The agent reads and edits files, then asks to run git push. The request shows in the composer with Always allow, Deny and Allow. After Allow, the agent pushes the branch, and the turn folds to its answer and the files it changed."
        >
            <ChatScene />
        </Stage>
    );
}

function ChatScene() {
    const step = useTimeline(STEPS);
    const asking = step === 2 || step === 3;
    const done = step === 4;
    const status = asking ? 'needs-you' : done ? 'idle' : 'running';

    return (
        <div className="absolute inset-0">
            <AppWindow
                sidebar={
                    <Sidebar
                        waiting={asking ? [{ id: 'waiting', name: 'Saved carts', icon: 'claude', status: 'needs-you' }] : []}
                        rows={[
                            { id: 'checkout', name: 'Checkout', icon: Hash },
                            { id: 'chat', name: 'Saved carts', icon: 'claude', status, selected: true },
                            { id: 'dev', name: 'dev server', icon: Terminal }
                        ]}
                    />
                }
                toolbar={<TopRow view={{ icon: 'claude', name: 'Saved carts' }} />}
                rail={<Rail />}
            >
                <div className="absolute inset-0 flex flex-col bg-surface">
                    <div className="mx-auto flex min-h-0 w-full max-w-[560px] grow flex-col gap-3 overflow-hidden pt-6">
                        <UserBubble>Add saved carts as the brief says, and push the branch when the tests pass.</UserBubble>
                        <TurnHeader
                            seconds={done ? 41 : asking ? step + 1 : step * 8 + 5}
                            state={done ? 'done' : asking ? 'waiting' : 'working'}
                            counts={step === 0 ? undefined : step === 1 ? '3 steps' : '4 steps'}
                        />
                        {step >= 1 && !done && (
                            <ToolGroup tool="read" summary="1 file, 1 file edited, 1 command" running={step === 1 ? 'bun test' : undefined} />
                        )}
                        <AssistantText shown={asking} text="Saved carts work and all 50 tests pass. I'll push the branch now." />
                        <Reveal shown={asking}>
                            <ToolRow tool="bash" detail="git push origin saved-carts" waiting />
                        </Reveal>
                        <AssistantText shown={done} text="Saved carts work, all 50 tests pass and the branch is pushed." />
                        <Reveal shown={done} delay={0.8}>
                            <ChangedFiles paths={['src/cart.ts']} added={18} removed={4} />
                        </Reveal>
                    </div>
                    <div className="mx-auto w-full max-w-[600px] px-4 pb-5">
                        <Composer
                            working={!done}
                            prompt={asking ? <ApprovalCard cwd="~/acme-web" command="git push origin saved-carts" pressed={step === 3} /> : undefined}
                        />
                    </div>
                </div>
            </AppWindow>
        </div>
    );
}
