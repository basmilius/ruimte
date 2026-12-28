import type { ToolRunCardProps } from '@adecore/agents-react';
import { LazyBoundary, lazyNamed } from '@adecore/ui';

// The look of a tool is known before a project opens, while only a thread draws its card.
const ComputerCard = lazyNamed(() => import('@/chat/ComputerCard'), 'ComputerCard');

export function ComputerRunCard(props: ToolRunCardProps) {
    return (
        <LazyBoundary>
            <ComputerCard {...props} />
        </LazyBoundary>
    );
}
