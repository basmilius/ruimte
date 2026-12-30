import type { ToolRunCardProps } from '@adecore/agents-react';
import { LazyBoundary, lazyNamed } from '@adecore/ui';
import { runParts } from '@/chat/run-parts';

// The look of a tool is known before a project opens, while only a thread draws its card.
const CARDS = {
    computer: lazyNamed(() => import('@/chat/ComputerCard'), 'ComputerCard'),
    browser: lazyNamed(() => import('@/chat/BrowserRunCard'), 'BrowserRunCard')
};

/* One card per kind of tool a run holds, in the order of its calls. Only the last of each kind can still have a session. */
export function RuimteRunCard(props: ToolRunCardProps) {
    const parts = runParts(props.steps);

    const cards = parts.map(({ family, steps }, i) => {
        const Card = CARDS[family];
        const lastOfKind = i === parts.findLastIndex((part) => part.family === family);

        return (
            <LazyBoundary key={steps[0]!.id}>
                <Card {...props} steps={steps} latest={props.latest && lastOfKind} wentOn={i < parts.length - 1} />
            </LazyBoundary>
        );
    });

    return cards.length === 1 ? cards[0] : <div className="flex flex-col gap-2">{cards}</div>;
}
