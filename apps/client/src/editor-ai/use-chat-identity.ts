import { useProviders } from '@adecore/agents-react/state';
import type { AgentKind, ProviderInfo } from '@ruimte/contracts';
import { useAnyChat } from '@/chat-offer/chat-chooser';

interface ChatIdentity {
    /* False once the chat is gone from the project, which leaves the card without a way to open it. */
    exists: boolean;
    title: string | null;
}

export function useChatIdentity(chatId: string): ChatIdentity {
    const chat = useAnyChat(chatId);

    return { exists: chat !== undefined, title: chat?.title ?? null };
}

/* A CLI's name as the app calls it, such as Claude Code; the kind itself where the machine does not list it. */
export function providerNameOf(providers: readonly ProviderInfo[], kind: AgentKind | undefined): string {
    return providers.find((provider) => provider.kind === kind)?.name ?? kind ?? '';
}

export function useProviderName(kind: AgentKind | undefined): string {
    const providers = useProviders((s) => s.providers);
    return providerNameOf(providers, kind);
}
