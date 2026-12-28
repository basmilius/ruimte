import { hasProviderLogo, ProviderLogo } from '@adecore/agents-react/providers';
import type { AgentKind } from '@ruimte/contracts';

/* An agent's mark in the color of its chat; an agent without a mark of its own is a dot. */
export function ChatMark({ provider, color, size }: { provider: AgentKind | null | undefined; color: string; size: number }) {
    return (
        <span className="flex shrink-0 items-center" style={{ color: `var(${color})` }}>
            {hasProviderLogo(provider) ? <ProviderLogo provider={provider} size={size} /> : <span className="size-2 rounded-full bg-current" />}
        </span>
    );
}

/* The mark of a chat something came from, in a dashed ring while that is a guess. */
export function ChatOriginMark({ provider, color, certain }: { provider: AgentKind | null | undefined; color: string; certain: boolean }) {
    if (certain) {
        return <ChatMark provider={provider} color={color} size={14} />;
    }

    return (
        <span className="grid size-4 shrink-0 place-items-center rounded-full border border-dashed" style={{ borderColor: `var(${color})` }}>
            <ChatMark provider={provider} color={color} size={10} />
        </span>
    );
}
