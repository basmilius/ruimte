'use client';

import { CanvasNode } from '../app/canvas.tsx';
import { AssistantText, PromptStack, QuestionCard } from '../app/chat.tsx';
import { useTimeline } from '../film/playback.ts';
import { Stage } from '../film/Stage.tsx';

const STEPS = [1600, 2200, 350, 4800] as const;
const CHOICES = [
    { label: 'Keep for 30 days', detail: 'Let customers pick up later.' },
    { label: 'Clear on sign-out', detail: 'Start with an empty cart.' }
] as const;

export function QuestionVignette() {
    return (
        <Stage
            width={640}
            height={460}
            label="The checkout agent asks how long to keep a saved cart. A question card shows two choices and a free-text answer. The person selects Keep for 30 days."
        >
            <QuestionScene />
        </Stage>
    );
}

function QuestionScene() {
    const step = useTimeline(STEPS);
    return (
        <div className="absolute inset-0">
            <CanvasNode rect={{ x: 26, y: 20, w: 414, h: 126 }} kind="chat" agent title="Saved carts" status="needs-you">
                <div className="px-4 py-3">
                    <AssistantText shown text="The cart now survives sign-in. I need your decision on how long to keep it." />
                </div>
            </CanvasNode>
            <div className="absolute top-[172px] right-6 w-[510px]">
                <PromptStack title="Saved carts" meta="Question">
                    <QuestionCard question="How long should we keep a saved cart?" choices={CHOICES} picked={step >= 1} pressed={step === 2} />
                </PromptStack>
            </div>
        </div>
    );
}
