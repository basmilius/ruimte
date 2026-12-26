import { AgentIcon } from '@adecore/agents-react/providers';
import type { AgentKind } from '@ruimte/contracts';

/* The mark of a CLI where a person starts one: Claude's in its own color, any other in the color of the text. */
export function AgentMark({ kind, size }: { kind: AgentKind; size: number }) {
    return <AgentIcon kind={kind} size={size} className={kind === 'claude' ? 'text-chart-claude' : undefined} />;
}
